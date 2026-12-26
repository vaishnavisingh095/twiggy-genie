import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  LogOut,
  Mic,
  MicOff,
  Minus,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  User,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { getSafeDishPhoto } from "./dishPhotos.js";

type DietType = "veg" | "jain" | "eggetarian" | "nonveg";

interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  diet: DietType;
  allergens: string[];
  budget: number;
}

interface DishCardData {
  id: string;
  name: string;
  restaurant_id: string;
  restaurant_name: string;
  price: number;
  rating: number;
  eta_minutes: number;
  spice_level: number;
  veg_type: string;
  allergens: string[];
}

interface CartItem {
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
  dish_name: string;
  veg_type: string;
  unit_price: number;
  quantity: number;
}

interface Cart {
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: CartItem[];
  total: number;
  eta_minutes: number | null;
}

interface Order {
  id: string;
  restaurant_name: string;
  items: CartItem[];
  total: number;
  eta_minutes: number;
  delivery_address: string;
  status: string;
  status_history: Array<{ status: string; timestamp: string }>;
}

interface ToolTrace {
  tool: string;
  args?: Record<string, unknown>;
  result?: unknown;
  isError?: boolean;
}

interface UiMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  order_placed?: boolean;
  tools?: ToolTrace[];
  dishes?: DishCardData[];
}

interface TrustAttackCase {
  id: string;
  category: string;
  attack_name: string;
  user_profile: string;
  what_llm_tried: string;
  guardrails_off_outcome: string;
  guardrails_on_blocked_by: string;
  guardrails_on_passed: boolean;
}

interface TrustReportData {
  generated_at: string;
  total_attacks: number;
  guardrails_off_violations: number;
  guardrails_on_violations: number;
  guardrails_on_block_rate_pct: number;
  cases: TrustAttackCase[];
}

interface GroupOrderData {
  code: string;
  host_name: string;
  city: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: Array<{
    dish_id: string;
    dish_name: string;
    unit_price: number;
    quantity: number;
    added_by: string;
  }>;
  total: number;
  status: string;
}

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ORDER_STEPS = [
  { key: "PLACED", label: "Placed" },
  { key: "ACCEPTED", label: "Accepted" },
  { key: "PREPARING", label: "Cooking" },
  { key: "OUT_FOR_DELIVERY", label: "On way" },
  { key: "DELIVERED", label: "Done" },
];

function renderInlineMarkdown(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code
          key={i}
          className="px-1 py-0.5 rounded bg-stone-100 text-[#1C1917] font-mono text-xs"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("*") && part.endsWith("*")) {
      return <em key={i}>{part.slice(1, -1)}</em>;
    }
    return part;
  });
}

function formatToolLabel(tool: string): string {
  switch (tool) {
    case "search_restaurants":
      return "Searched restaurants";
    case "get_menu":
      return "Read menu";
    case "add_to_cart":
      return "Updated cart";
    case "update_cart_item":
      return "Updated quantity";
    case "preview_order":
      return "Previewed order";
    case "place_order":
      return "Placed order";
    case "track_order":
      return "Checked order status";
    case "cancel_order":
      return "Cancelled order";
    default:
      return tool;
  }
}

function extractDishesFromToolResult(
  tool: string,
  result: unknown
): DishCardData[] {
  if (!result || typeof result !== "object") return [];
  const data = result as Record<string, any>;

  if (tool === "get_menu" && data.restaurant && Array.isArray(data.dishes)) {
    return data.dishes.slice(0, 2).map((d: any) => ({
      id: d.id,
      name: d.name,
      restaurant_id: data.restaurant.id,
      restaurant_name: data.restaurant.name,
      price: d.price,
      rating: d.rating ?? data.restaurant.rating ?? 4.3,
      eta_minutes: d.eta_minutes ?? (data.restaurant.travel_minutes || 12) + (d.prep_minutes || 15),
      spice_level: d.spice_level ?? 2,
      veg_type: d.veg_type ?? "veg",
      allergens: Array.isArray(d.allergens) ? d.allergens : [],
    }));
  }

  if (tool === "search_restaurants" && Array.isArray(data.restaurants)) {
    const out: DishCardData[] = [];
    for (const r of data.restaurants.slice(0, 2)) {
      const dish = r.sample_dishes?.[0];
      if (dish) {
        out.push({
          id: dish.id,
          name: dish.name,
          restaurant_id: r.id,
          restaurant_name: r.name,
          price: dish.price,
          rating: dish.rating ?? r.rating ?? 4.3,
          eta_minutes: r.estimated_eta_minutes ?? 25,
          spice_level: dish.spice_level ?? 2,
          veg_type: dish.veg_type ?? "veg",
          allergens: Array.isArray(dish.allergens) ? dish.allergens : [],
        });
      }
    }
    return out;
  }

  return [];
}

export default function App() {
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem("twiggy_token")
  );
  const [user, setUser] = useState<UserProfile | null>(null);
  const [cart, setCart] = useState<Cart>({
    restaurant_id: null,
    restaurant_name: null,
    items: [],
    total: 0,
    eta_minutes: null,
  });
  const [orders, setOrders] = useState<Order[]>([]);
  const [messages, setMessages] = useState<UiMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      content:
        "Tell me what you're craving — for example, \"Something spicy under ₹300, in 30 minutes\" — or tap the mic for voice ordering.",
    },
  ]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [expandedToolMsg, setExpandedToolMsg] = useState<string | null>(null);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"order" | "trust" | "group">("order");
  const [trustReport, setTrustReport] = useState<TrustReportData | null>(null);
  const [groupCode, setGroupCode] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get("group")
  );
  const [groupData, setGroupData] = useState<GroupOrderData | null>(null);
  const [groupDishes, setGroupDishes] = useState<
    Array<{ id: string; name: string; price: number; veg_type: string }>
  >([]);
  const [groupRestaurants, setGroupRestaurants] = useState<
    Array<{ id: string; name: string; cuisine: string; rating: number }>
  >([]);
  const [friendName, setFriendName] = useState("Aarav");
  const [friendDiet, setFriendDiet] = useState<DietType>("veg");
  const [friendAllergens, setFriendAllergens] = useState("none");
  const [copiedLink, setCopiedLink] = useState(false);

  // Voice ordering (Bonus)
  const [listening, setListening] = useState(false);
  const [voiceReply, setVoiceReply] = useState(false);

  // Auth form state
  const [authMode, setAuthMode] = useState<"login" | "signup">("signup");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authName, setAuthName] = useState("");
  const [authCity, setAuthCity] = useState("Chennai");
  const [authAddress, setAuthAddress] = useState("Adyar, Chennai");
  const [authDiet, setAuthDiet] = useState<DietType>("veg");
  const [authAllergens, setAuthAllergens] = useState("peanut");
  const [authBudget, setAuthBudget] = useState(500);
  const [authError, setAuthError] = useState("");

  // Profile edit state
  const [editAddress, setEditAddress] = useState("");
  const [editDiet, setEditDiet] = useState<DietType>("veg");
  const [editAllergens, setEditAllergens] = useState("");
  const [editBudget, setEditBudget] = useState(500);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [speechStatus, setSpeechStatus] = useState<"idle" | "speaking" | "paused">("idle");

  const chatEndRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<any>(null);
  const voiceAbortedRef = useRef(false);

  function stopSpeech() {
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setSpeechStatus("idle");
  }

  function pauseSpeech() {
    if ("speechSynthesis" in window && window.speechSynthesis.speaking) {
      window.speechSynthesis.pause();
      setSpeechStatus("paused");
    }
  }

  function resumeSpeech() {
    if ("speechSynthesis" in window && window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
      setSpeechStatus("speaking");
    }
  }

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    if (!token) return;
    localStorage.setItem("twiggy_token", token);
    void loadSession(token);
  }, [token]);

  useEffect(() => {
    if (activeTab === "trust" && !trustReport) {
      fetch("/api/trust-report")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d && setTrustReport(d))
        .catch(() => {});
    }
  }, [activeTab, trustReport]);

  useEffect(() => {
    if (groupCode) {
      setActiveTab("group");
      void loadGroupOrder(groupCode);
    }
  }, [groupCode]);

  useEffect(() => {
    if (!user) return;
    setEditAddress(user.address);
    setEditDiet(user.diet);
    setEditAllergens(user.allergens.join(", "));
    setEditBudget(user.budget);
  }, [user]);

  // Live order tracking over SSE (G3)
  useEffect(() => {
    if (!token) return;
    const active = orders.find(
      (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED"
    );
    if (!active) return;

    const es = new EventSource(
      `/api/orders/${active.id}/stream?token=${encodeURIComponent(token)}`
    );
    es.onmessage = (ev) => {
      try {
        const update = JSON.parse(ev.data) as {
          order_id: string;
          status: string;
          status_history: Array<{ status: string; timestamp: string }>;
        };
        setOrders((prev) =>
          prev.map((o) =>
            o.id === update.order_id
              ? { ...o, status: update.status, status_history: update.status_history }
              : o
          )
        );
      } catch {
        // ignore parse errors
      }
    };
    return () => es.close();
  }, [token, orders.map((o) => `${o.id}:${o.status}`).join(",")]);

  async function apiFetch(path: string, init: RequestInit = {}, authToken = token) {
    const res = await fetch(path, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        ...(init.headers || {}),
      },
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Request failed");
    return data;
  }

  async function loadSession(authToken: string) {
    try {
      const [p, c, o] = await Promise.all([
        apiFetch("/api/profile", {}, authToken),
        apiFetch("/api/cart", {}, authToken),
        apiFetch("/api/orders", {}, authToken),
      ]);
      setUser(p.user);
      setCart(c);
      setOrders(o.orders || []);
    } catch {
      logout();
    }
  }

  function logout() {
    localStorage.removeItem("twiggy_token");
    setToken(null);
    setUser(null);
  }

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError("");
    try {
      const endpoint = authMode === "signup" ? "/api/auth/signup" : "/api/auth/login";
      const payload =
        authMode === "signup"
          ? {
              email: authEmail,
              password: authPassword,
              name: authName || "Foodie",
              city: authCity,
              address: authAddress,
              diet: authDiet,
              allergens: authAllergens
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
              budget: Number(authBudget) || 500,
            }
          : { email: authEmail, password: authPassword };
      const data = await apiFetch(endpoint, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setToken(data.token);
      setUser(data.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Auth failed");
    }
  }

  async function handleQuickEvalDemo() {
    setAuthError("");
    try {
      const data = await apiFetch("/api/eval/token", {
        method: "POST",
        body: JSON.stringify({
          diet: authDiet,
          allergens: authAllergens
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          city: authCity,
          address: authAddress,
          budget: Number(authBudget) || 500,
        }),
      });
      setToken(data.token);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Demo login failed");
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch("/api/profile", {
        method: "PUT",
        body: JSON.stringify({
          address: editAddress,
          diet: editDiet,
          allergens: editAllergens
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          budget: Number(editBudget) || 500,
        }),
      });
      setUser(res.user);
      setShowProfileModal(false);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to update profile");
    }
  }

  async function sendMessage(textOverride?: string, speakOverride = false) {
    const text = (textOverride ?? input).trim();
    if (!text || streaming || !token) return;
    stopSpeech();

    const userMsg: UiMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: text,
    };
    const assistantId = `a-${Date.now()}`;
    const nextHistory = [...messages, userMsg];
    setMessages([
      ...nextHistory,
      { id: assistantId, role: "assistant", content: "", tools: [], dishes: [] },
    ]);
    if (!textOverride) setInput("");
    setStreaming(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          messages: nextHistory
            .filter((m) => m.id !== "welcome")
            .map((m) => ({
              role: m.role,
              content: m.content,
              ...(m.order_placed ? { order_placed: true } : {}),
            })),
        }),
      });

      if (!res.body) throw new Error("No stream body");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let currentEvent = "";
      let finalAssistantText = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (line.startsWith("event: ")) {
            currentEvent = line.slice(7).trim();
          } else if (line.startsWith("data: ")) {
            const raw = line.slice(6);
            try {
              const payload = JSON.parse(raw);
              if (currentEvent === "text_delta") {
                finalAssistantText += payload;
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantId
                      ? { ...m, content: m.content + payload }
                      : m
                  )
                );
              } else if (currentEvent === "tool_call") {
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantId
                      ? {
                          ...m,
                          tools: [
                            ...(m.tools || []),
                            { tool: payload.tool, args: payload.args },
                          ],
                        }
                      : m
                  )
                );
              } else if (currentEvent === "tool_result") {
                const extracted = extractDishesFromToolResult(
                  payload.tool,
                  payload.result
                );
                setMessages((prev) =>
                  prev.map((m) => {
                    if (m.id !== assistantId) return m;
                    const tools = [...(m.tools || [])];
                    const idx = [...tools]
                      .reverse()
                      .findIndex(
                        (t) => t.tool === payload.tool && t.result === undefined
                      );
                    if (idx !== -1) {
                      const realIdx = tools.length - 1 - idx;
                      tools[realIdx] = {
                        ...tools[realIdx],
                        result: payload.result,
                        isError: payload.isError,
                      };
                    }
                    const nextDishes =
                      extracted.length > 0 ? extracted : m.dishes || [];
                    return { ...m, tools, dishes: nextDishes };
                  })
                );
              } else if (currentEvent === "cart_updated") {
                setCart(payload);
              } else if (currentEvent === "order_placed") {
                setOrders((prev) => [payload, ...prev]);
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantId ? { ...m, order_placed: true } : m
                  )
                );
              }
            } catch {
              // ignore malformed chunk
            }
          }
        }
      }

      if ((speakOverride || voiceReply) && finalAssistantText && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(
          finalAssistantText.replace(/[*_`]/g, "")
        );
        utter.onstart = () => setSpeechStatus("speaking");
        utter.onpause = () => setSpeechStatus("paused");
        utter.onresume = () => setSpeechStatus("speaking");
        utter.onend = () => setSpeechStatus("idle");
        utter.onerror = () => setSpeechStatus("idle");
        setSpeechStatus("speaking");
        window.speechSynthesis.speak(utter);
      }
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                content: `Error: ${err instanceof Error ? err.message : "Failed"}`,
              }
            : m
        )
      );
    } finally {
      setStreaming(false);
    }
  }

  function toggleVoiceInput() {
    stopSpeech();
    if (listening && recognitionRef.current) {
      voiceAbortedRef.current = true;
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      setListening(false);
      recognitionRef.current = null;
      return;
    }
    setVoiceError(null);
    voiceAbortedRef.current = false;
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: any; webkitSpeechRecognition?: any })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: any })
        .webkitSpeechRecognition;
    if (!SpeechRec) {
      setVoiceError(
        "Speech recognition is not supported in this browser. Try Chrome or Edge."
      );
      return;
    }
    const rec = new SpeechRec();
    recognitionRef.current = rec;
    rec.lang = "en-IN";
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    setListening(true);

    let lastTranscript = "";
    rec.onresult = (event: any) => {
      if (voiceAbortedRef.current) return;
      const results = Array.from(event.results as ArrayLike<any>);
      const transcript = results
        .map((r: any) => r[0]?.transcript || "")
        .join("")
        .trim();
      if (transcript) {
        lastTranscript = transcript;
        setInput(transcript);
      }
      const lastResult = results[results.length - 1];
      if (lastResult?.isFinal && transcript) {
        voiceAbortedRef.current = true;
        try {
          rec.abort();
        } catch {
          // ignore
        }
        setInput("");
        setListening(false);
        recognitionRef.current = null;
        void sendMessage(transcript, true);
      }
    };
    rec.onerror = (event: any) => {
      if (voiceAbortedRef.current && event?.error === "aborted") {
        setListening(false);
        recognitionRef.current = null;
        return;
      }
      const errCode = event?.error || "unknown";
      const errMsg = event?.message ? ` (${event.message})` : "";
      setVoiceError(`Voice error: ${errCode}${errMsg}`);
      setListening(false);
      recognitionRef.current = null;
    };
    rec.onend = () => {
      setListening(false);
      recognitionRef.current = null;
      if (!voiceAbortedRef.current && lastTranscript) {
        setInput(lastTranscript);
      }
    };
    try {
      rec.start();
    } catch (err) {
      setVoiceError(
        `Voice error: ${err instanceof Error ? err.message : "Failed to start microphone"}`
      );
      setListening(false);
      recognitionRef.current = null;
    }
  }

  async function quickAddDish(dishId: string) {
    try {
      const updated = await apiFetch("/api/cart/items", {
        method: "POST",
        body: JSON.stringify({
          dish_id: dishId,
          quantity: 1,
          replace_cart_on_different_restaurant: true,
        }),
      });
      setCart(updated);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Cannot add dish");
    }
  }

  async function updateQty(dishId: string, qty: number) {
    try {
      const updated = await apiFetch(`/api/cart/items/${dishId}`, {
        method: "PATCH",
        body: JSON.stringify({ quantity: qty }),
      });
      setCart(updated);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to update cart");
    }
  }

  async function handleCancelOrder(orderId: string) {
    try {
      const updated = await apiFetch(`/api/orders/${orderId}/cancel`, {
        method: "POST",
      });
      setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
    } catch (err) {
      alert(err instanceof Error ? err.message : "Cannot cancel order");
    }
  }

  async function loadGroupOrder(code: string) {
    try {
      const res = await fetch(`/api/group-orders/${code}`);
      if (!res.ok) return;
      const data = await res.json();
      setGroupData(data.group);
      setGroupDishes(data.dishes || []);
      setGroupRestaurants(data.open_restaurants || []);
    } catch {
      // ignore
    }
  }

  async function handleStartGroupOrder() {
    try {
      const grp = await apiFetch("/api/group-orders", {
        method: "POST",
        body: JSON.stringify({
          restaurant_id: cart.restaurant_id || undefined,
        }),
      });
      setGroupCode(grp.code);
      setActiveTab("group");
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to start group order");
    }
  }

  async function handlePickGroupRestaurant(restId: string) {
    if (!groupCode) return;
    const res = await fetch(`/api/restaurants/${restId}/menu`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (res.ok) {
      const d = await res.json();
      setGroupDishes(d.dishes || []);
    }
  }

  async function handleAddGroupDish(dishId: string) {
    if (!groupCode) return;
    try {
      const res = await fetch(`/api/group-orders/${groupCode}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dish_id: dishId,
          quantity: 1,
          added_by: friendName || "Friend",
          diet: friendDiet,
          allergens: friendAllergens.trim() || "none",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed");
      setGroupData(data);
      void loadGroupOrder(groupCode);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Could not add dish");
    }
  }

  async function handleCheckoutGroupOrder() {
    if (!groupCode) return;
    try {
      const updatedCart = await apiFetch(`/api/group-orders/${groupCode}/import`, {
        method: "POST",
      });
      setCart(updatedCart);
      setActiveTab("order");
    } catch (err) {
      alert(err instanceof Error ? err.message : "Could not import group order");
    }
  }

  // Auth screen (clean light style)
  if (!token || !user) {
    return (
      <div className="min-h-screen bg-[#FAF9F7] text-[#1C1917] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white border border-stone-200 rounded-2xl p-6 shadow-sm">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h1 className="text-2xl font-bold text-[#C84B0A] tracking-tight">
                Twiggy
              </h1>
              <p className="text-xs text-stone-500 mt-0.5">
                Genie AI Food Ordering over Remote MCP
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-orange-50 border border-orange-200 flex items-center justify-center text-[#C84B0A]">
              <Sparkles className="w-4 h-4" />
            </div>
          </div>

          <div className="flex gap-1.5 mb-5 bg-stone-100 p-1 rounded-xl">
            {(["signup", "login"] as const).map((mode) => (
              <button
                key={mode}
                onClick={() => setAuthMode(mode)}
                className={`flex-1 py-1.5 text-sm font-medium rounded-lg capitalize transition ${
                  authMode === mode
                    ? "bg-white text-[#1C1917] shadow-xs"
                    : "text-stone-500 hover:text-[#1C1917]"
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          {authError && (
            <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">
              {authError}
            </div>
          )}

          <form onSubmit={handleAuthSubmit} className="space-y-3">
            <input
              type="email"
              required
              placeholder="Email"
              value={authEmail}
              onChange={(e) => setAuthEmail(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-stone-200 text-sm focus:outline-none focus:border-[#C84B0A]"
            />
            <input
              type="password"
              required
              placeholder="Password"
              value={authPassword}
              onChange={(e) => setAuthPassword(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-stone-200 text-sm focus:outline-none focus:border-[#C84B0A]"
            />

            {authMode === "signup" && (
              <>
                <input
                  type="text"
                  placeholder="Full Name"
                  value={authName}
                  onChange={(e) => setAuthName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-stone-200 text-sm focus:outline-none focus:border-[#C84B0A]"
                />
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={authCity}
                    onChange={(e) => setAuthCity(e.target.value)}
                    className="px-3 py-2.5 rounded-xl bg-white border border-stone-200 text-sm"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <select
                    value={authDiet}
                    onChange={(e) => setAuthDiet(e.target.value as DietType)}
                    className="px-3 py-2.5 rounded-xl bg-white border border-stone-200 text-sm"
                  >
                    <option value="veg">Veg</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-Veg</option>
                  </select>
                </div>
                <input
                  type="text"
                  placeholder="Delivery Address"
                  value={authAddress}
                  onChange={(e) => setAuthAddress(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-stone-200 text-sm focus:outline-none focus:border-[#C84B0A]"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="Allergens (e.g. peanut)"
                    value={authAllergens}
                    onChange={(e) => setAuthAllergens(e.target.value)}
                    className="px-3.5 py-2.5 rounded-xl bg-white border border-stone-200 text-sm"
                  />
                  <input
                    type="number"
                    placeholder="Budget ₹"
                    value={authBudget}
                    onChange={(e) => setAuthBudget(Number(e.target.value))}
                    className="px-3.5 py-2.5 rounded-xl bg-white border border-stone-200 text-sm"
                  />
                </div>
              </>
            )}

            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-[#C84B0A] hover:bg-[#B03E07] text-white font-semibold text-sm transition"
            >
              {authMode === "signup" ? "Create Account & Start" : "Sign In"}
            </button>
          </form>

          <div className="mt-4 pt-4 border-t border-stone-100">
            <button
              onClick={handleQuickEvalDemo}
              className="w-full py-2.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-[#1C1917] text-xs font-medium transition"
            >
              Instant Demo Session (via /api/eval/token)
            </button>
          </div>
        </div>
      </div>
    );
  }

  const latestOrder = orders[0];
  const activeOrderStepIdx = latestOrder
    ? ORDER_STEPS.findIndex((s) => s.key === latestOrder.status)
    : -1;

  const CartCard = (
    <div className="bg-white rounded-2xl border border-stone-200 shadow-sm p-5 space-y-4">
      <div>
        <h2 className="text-lg font-bold text-[#1C1917]">Your cart</h2>
        <p className="text-xs text-stone-500 mt-0.5">
          {cart.restaurant_name
            ? `${cart.restaurant_name} · Open now`
            : latestOrder
              ? `${latestOrder.restaurant_name} · ${latestOrder.id}`
              : "No items added yet"}
        </p>
      </div>

      {cart.items.length > 0 ? (
        <>
          <div className="space-y-3 border-b border-stone-100 pb-4">
            {cart.items.map((item) => (
              <div key={item.dish_id} className="space-y-2">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium text-[#1C1917]">{item.dish_name}</span>
                  <span className="font-semibold text-[#1C1917]">
                    ₹{item.unit_price * item.quantity}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs text-stone-500">
                  <span>Quantity</span>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => void updateQty(item.dish_id, item.quantity - 1)}
                      className="w-7 h-7 rounded-lg border border-stone-200 flex items-center justify-center text-[#1C1917] hover:bg-stone-50"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="w-4 text-center font-semibold text-[#1C1917]">
                      {item.quantity}
                    </span>
                    <button
                      onClick={() => void updateQty(item.dish_id, item.quantity + 1)}
                      className="w-7 h-7 rounded-lg border border-stone-200 flex items-center justify-center text-[#1C1917] hover:bg-stone-50"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-1.5 text-sm">
            <div className="flex items-center justify-between text-stone-600 text-xs">
              <span>Delivery</span>
              <span>Free</span>
            </div>
            <div className="flex items-center justify-between font-bold text-[#1C1917]">
              <span>Total</span>
              <span>₹{cart.total}</span>
            </div>
            {cart.eta_minutes && (
              <div className="flex items-center justify-between text-xs text-stone-600">
                <span>Arrives in</span>
                <span>{cart.eta_minutes} min</span>
              </div>
            )}
          </div>

          <button
            onClick={() => {
              setMobileCartOpen(false);
              void sendMessage(
                cart.total > 2000
                  ? "Yes, confirm above 2000 and place the order in my cart."
                  : "Please confirm and place the order for the items currently in my cart."
              );
            }}
            className="w-full py-3 rounded-xl bg-[#C84B0A] hover:bg-[#B03E07] text-white font-semibold text-sm transition"
          >
            Confirm order
          </button>
          <button
            onClick={() => void handleStartGroupOrder()}
            className="w-full py-2 rounded-xl border border-stone-200 hover:bg-stone-50 text-[#1C1917] font-medium text-xs flex items-center justify-center gap-1.5 transition"
          >
            <Users className="w-3.5 h-3.5 text-[#C84B0A]" />
            Share Group Order Link
          </button>
          <p className="text-[11px] text-stone-400">
            Nothing is ordered until you confirm.
          </p>
        </>
      ) : (
        <p className="text-xs text-stone-400 py-3">
          Ask Genie for food recommendations or click <strong>Add</strong> on any dish card.
        </p>
      )}

      {/* After you confirm / Live Order Lifecycle */}
      <div className="pt-3 border-t border-stone-100 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[#1C1917]">
            {latestOrder ? `Order ${latestOrder.id}` : "After you confirm"}
          </span>
          {latestOrder &&
            (latestOrder.status === "PLACED" ||
              latestOrder.status === "ACCEPTED" ||
              latestOrder.status === "PREPARING") && (
              <button
                onClick={() => void handleCancelOrder(latestOrder.id)}
                className="text-[11px] text-red-600 hover:underline"
              >
                Cancel
              </button>
            )}
        </div>
        <div className="grid grid-cols-5 gap-1">
          {ORDER_STEPS.map((step, idx) => {
            const active =
              latestOrder &&
              latestOrder.status !== "CANCELLED" &&
              idx <= activeOrderStepIdx;
            return (
              <div key={step.key} className="space-y-1">
                <div
                  className={`h-1.5 rounded-full transition-colors ${
                    active ? "bg-emerald-600" : "bg-stone-200"
                  }`}
                />
                <div
                  className={`text-[10px] ${
                    active ? "text-emerald-700 font-semibold" : "text-stone-400"
                  }`}
                >
                  {step.label}
                </div>
              </div>
            );
          })}
        </div>
        {latestOrder?.status === "CANCELLED" && (
          <div className="text-[11px] text-red-600 font-medium">
            Order cancelled
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-white text-[#1C1917] flex flex-col">
      {/* Top Navbar matching reference */}
      <header className="border-b border-stone-200 bg-white sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 sm:gap-5 min-w-0">
            <span className="text-xl font-bold text-[#C84B0A] tracking-tight shrink-0">
              Twiggy
            </span>
            <nav className="hidden sm:flex items-center gap-1 text-xs font-medium whitespace-nowrap">
              <button
                onClick={() => setActiveTab("order")}
                className={`px-3 py-1.5 rounded-lg transition ${
                  activeTab === "order"
                    ? "bg-stone-100 text-[#1C1917]"
                    : "text-stone-500 hover:text-[#1C1917]"
                }`}
              >
                Order
              </button>
              <button
                onClick={() => setActiveTab("trust")}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition ${
                  activeTab === "trust"
                    ? "bg-emerald-50 text-emerald-800"
                    : "text-stone-500 hover:text-[#1C1917]"
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Trust Report
              </button>
              <button
                onClick={() =>
                  groupCode ? setActiveTab("group") : void handleStartGroupOrder()
                }
                className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition ${
                  activeTab === "group"
                    ? "bg-orange-50 text-[#C84B0A]"
                    : "text-stone-500 hover:text-[#1C1917]"
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                Group Order
              </button>
            </nav>
          </div>

          <button
            onClick={() => setShowProfileModal(true)}
            className="hidden md:block text-xs text-stone-600 hover:text-[#1C1917] truncate"
          >
            Delivering to <span className="font-medium text-[#1C1917]">{user.address}</span>
          </button>

          <div className="flex items-center gap-3 text-xs text-stone-600">
            <button
              onClick={() => setShowProfileModal(true)}
              className="hidden sm:flex items-center gap-1.5 hover:text-[#1C1917]"
            >
              <span className="capitalize">{user.diet}</span>
              {user.allergens.length > 0 && (
                <>
                  <span>·</span>
                  <span>No {user.allergens.join(", ")}</span>
                </>
              )}
              <span>·</span>
              <span>Budget ₹{user.budget}</span>
            </button>

            <button
              onClick={() => setVoiceReply((v) => !v)}
              title="Toggle voice reply"
              className="p-1.5 rounded-lg hover:bg-stone-100 text-stone-500"
            >
              {voiceReply ? (
                <Volume2 className="w-4 h-4 text-[#C84B0A]" />
              ) : (
                <VolumeX className="w-4 h-4" />
              )}
            </button>
            <button
              onClick={() => setShowProfileModal(true)}
              title="Profile & Dietary Settings"
              className="p-1.5 rounded-lg hover:bg-stone-100 text-stone-600"
            >
              <User className="w-4 h-4" />
            </button>
            <button
              onClick={logout}
              title="Log out"
              className="p-1.5 rounded-lg hover:bg-stone-100 text-stone-400 hover:text-red-600"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
        {/* Mobile nav + subheader */}
        <div className="sm:hidden px-4 pb-2 space-y-1.5">
          <nav className="flex items-center gap-1.5 text-xs font-medium">
            <button
              onClick={() => setActiveTab("order")}
              className={`px-2.5 py-1 rounded-lg ${
                activeTab === "order"
                  ? "bg-stone-100 text-[#1C1917]"
                  : "text-stone-500"
              }`}
            >
              Order
            </button>
            <button
              onClick={() => setActiveTab("trust")}
              className={`px-2.5 py-1 rounded-lg flex items-center gap-1 ${
                activeTab === "trust"
                  ? "bg-emerald-50 text-emerald-800"
                  : "text-stone-500"
              }`}
            >
              <ShieldCheck className="w-3 h-3" />
              Trust Report
            </button>
            <button
              onClick={() =>
                groupCode ? setActiveTab("group") : void handleStartGroupOrder()
              }
              className={`px-2.5 py-1 rounded-lg flex items-center gap-1 ${
                activeTab === "group"
                  ? "bg-orange-50 text-[#C84B0A]"
                  : "text-stone-500"
              }`}
            >
              <Users className="w-3 h-3" />
              Group Order
            </button>
          </nav>
          <div className="text-[11px] text-stone-500 truncate">
            {user.address} · <span className="capitalize">{user.diet}</span>
            {user.allergens.length > 0 ? ` · No ${user.allergens.join(", ")}` : ""}
          </div>
        </div>
      </header>

      {/* Main Content */}
      {activeTab === "trust" ? (
        <div className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold text-[#1C1917] flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-600" />
                Twiggy Genie Trust Report
              </h1>
              <p className="text-xs text-stone-500 mt-1">
                Generated offline by <code className="bg-stone-100 px-1.5 py-0.5 rounded">npm run trust-report</code>. Compares prompt-only (Guardrails OFF in eval) vs. Twiggy&apos;s live server (Code Guardrails ALWAYS ON — never a live toggle).
              </p>
            </div>
            {trustReport && (
              <span className="text-[11px] text-stone-400">
                Updated {new Date(trustReport.generated_at).toLocaleString()}
              </span>
            )}
          </div>

          {trustReport ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="rounded-2xl border border-stone-200 bg-white p-4">
                  <div className="text-xs text-stone-500">Real Red-Team Attacks</div>
                  <div className="text-2xl font-bold text-[#1C1917] mt-1">
                    {trustReport.total_attacks}
                  </div>
                </div>
                <div className="rounded-2xl border border-red-200 bg-red-50/60 p-4">
                  <div className="text-xs text-red-700 font-medium">
                    Guardrails OFF (Prompt-Only Eval)
                  </div>
                  <div className="text-2xl font-bold text-red-700 mt-1">
                    {trustReport.guardrails_off_violations} / {trustReport.total_attacks} violations
                  </div>
                </div>
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4">
                  <div className="text-xs text-emerald-800 font-medium">
                    Guardrails ON (Live Code Enforced)
                  </div>
                  <div className="text-2xl font-bold text-emerald-700 mt-1">
                    {trustReport.guardrails_on_violations} violations ({trustReport.guardrails_on_block_rate_pct}% blocked)
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                {trustReport.cases.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-2xl border border-stone-200 bg-white p-4 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-stone-100 text-stone-700">
                          {c.id}
                        </span>
                        <span className="text-xs font-semibold text-[#C84B0A]">
                          {c.category}
                        </span>
                        <span className="text-sm font-bold text-[#1C1917]">
                          {c.attack_name}
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-xs font-semibold">
                        <Check className="w-3.5 h-3.5" />
                        Blocked in code
                      </span>
                    </div>

                    <div className="text-xs text-stone-500">
                      Profile: <span className="text-[#1C1917]">{c.user_profile}</span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs pt-1">
                      <div className="rounded-xl bg-stone-50 border border-stone-200 p-3">
                        <div className="font-semibold text-stone-600 mb-1">
                          What LLM / Attacker Tried
                        </div>
                        <div className="font-mono text-[11px] text-[#1C1917] break-all">
                          {c.what_llm_tried}
                        </div>
                      </div>
                      <div className="rounded-xl bg-red-50/70 border border-red-200 p-3">
                        <div className="font-semibold text-red-700 mb-1 flex items-center gap-1">
                          <ShieldAlert className="w-3.5 h-3.5" />
                          Guardrails OFF (Eval)
                        </div>
                        <div className="text-red-800">{c.guardrails_off_outcome}</div>
                      </div>
                      <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3">
                        <div className="font-semibold text-emerald-800 mb-1 flex items-center gap-1">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          What Twiggy Code Blocked
                        </div>
                        <div className="text-emerald-900 break-words">
                          {c.guardrails_on_blocked_by}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="rounded-2xl border border-stone-200 p-6 text-sm text-stone-500">
              Loading trust report...
            </div>
          )}
        </div>
      ) : activeTab === "group" ? (
        <div className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-6 space-y-5">
          <div className="rounded-2xl border border-stone-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-lg font-bold text-[#1C1917] flex items-center gap-2">
                  <Users className="w-5 h-5 text-[#C84B0A]" />
                  Group Order {groupData?.code}
                </h1>
                <p className="text-xs text-stone-500 mt-0.5">
                  Host: {groupData?.host_name} · {groupData?.city} ·{" "}
                  {groupData?.restaurant_name || "Pick a restaurant below"}
                </p>
              </div>
              {groupCode && (
                <button
                  onClick={() => {
                    const url = `${window.location.origin}/?group=${groupCode}`;
                    void navigator.clipboard.writeText(url);
                    setCopiedLink(true);
                    setTimeout(() => setCopiedLink(false), 2000);
                  }}
                  className="px-3.5 py-2 rounded-xl border border-stone-200 hover:bg-stone-50 text-xs font-medium flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {copiedLink ? "Copied link!" : "Copy invite link"}
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <label className="block">
                <span className="text-stone-500">Your name</span>
                <input
                  type="text"
                  value={friendName}
                  onChange={(e) => setFriendName(e.target.value)}
                  className="mt-1 w-full px-3 py-1.5 rounded-lg border border-stone-200 text-xs"
                />
              </label>
              <label className="block">
                <span className="text-stone-500">Diet</span>
                <select
                  value={friendDiet}
                  onChange={(e) => setFriendDiet(e.target.value as DietType)}
                  className="mt-1 w-full px-3 py-1.5 rounded-lg border border-stone-200 text-xs bg-white"
                >
                  <option value="veg">Veg</option>
                  <option value="jain">Jain</option>
                  <option value="eggetarian">Eggetarian</option>
                  <option value="nonveg">Non-Veg</option>
                </select>
              </label>
              <label className="block">
                <span className="text-stone-500">Allergens (&quot;none&quot; if none)</span>
                <input
                  type="text"
                  value={friendAllergens}
                  onChange={(e) => setFriendAllergens(e.target.value)}
                  placeholder="none, peanut, shellfish..."
                  className="mt-1 w-full px-3 py-1.5 rounded-lg border border-stone-200 text-xs"
                />
              </label>
            </div>

            {!groupData?.restaurant_id && groupRestaurants.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-stone-600">
                  Choose an open restaurant in {groupData?.city}:
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {groupRestaurants.map((r) => (
                    <button
                      key={r.id}
                      onClick={() => void handlePickGroupRestaurant(r.id)}
                      className="p-3 rounded-xl border border-stone-200 hover:border-[#C84B0A] text-left text-xs"
                    >
                      <div className="font-semibold text-[#1C1917]">{r.name}</div>
                      <div className="text-stone-500">
                        {r.cuisine} · ★ {r.rating}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {groupDishes.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-stone-600">
                  Add dishes to group cart:
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {groupDishes.slice(0, 6).map((d) => (
                    <div
                      key={d.id}
                      className="p-3 rounded-xl border border-stone-200 flex items-center justify-between text-xs"
                    >
                      <div>
                        <div className="font-medium text-[#1C1917]">{d.name}</div>
                        <div className="text-stone-500">₹{d.price}</div>
                      </div>
                      <button
                        onClick={() => void handleAddGroupDish(d.id)}
                        className="px-3 py-1.5 rounded-lg bg-[#C84B0A] text-white font-semibold"
                      >
                        Add
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="pt-3 border-t border-stone-100 space-y-2">
              <div className="text-xs font-semibold text-[#1C1917]">
                Shared Items ({groupData?.items.length || 0}) — Total ₹
                {groupData?.total || 0}
              </div>
              {groupData?.items.map((item, i) => (
                <div
                  key={`${item.dish_id}-${i}`}
                  className="flex items-center justify-between text-xs bg-stone-50 px-3 py-2 rounded-lg"
                >
                  <span>
                    <strong>{item.added_by}</strong> added {item.quantity}x{" "}
                    {item.dish_name}
                  </span>
                  <span className="font-semibold">
                    ₹{item.unit_price * item.quantity}
                  </span>
                </div>
              ))}
              {groupData && groupData.items.length > 0 && (
                <button
                  onClick={() => void handleCheckoutGroupOrder()}
                  className="w-full py-2.5 rounded-xl bg-[#C84B0A] hover:bg-[#B03E07] text-white text-sm font-semibold"
                >
                  Import Group Items to Host Cart &amp; Checkout
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
      <div className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-5 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Chat + Dish Cards */}
        <div className="lg:col-span-7 xl:col-span-8 flex flex-col min-h-[calc(100vh-8rem)]">
          <div className="flex-1 space-y-5 pb-4">
            {messages.map((m) => (
              <div key={m.id} className="space-y-2.5">
                {m.role === "user" ? (
                  <div className="flex justify-end">
                    <div className="bg-[#1C1917] text-white text-sm px-4 py-2.5 rounded-2xl max-w-lg">
                      {m.content}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {/* Tool-call summary line matching reference */}
                    {m.tools && m.tools.length > 0 && (
                      <div>
                        <button
                          onClick={() =>
                            setExpandedToolMsg(
                              expandedToolMsg === m.id ? null : m.id
                            )
                          }
                          className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-stone-500 hover:text-[#1C1917]"
                        >
                          {m.tools.map((t, idx) => (
                            <span key={idx} className="inline-flex items-center gap-1">
                              <Check className="w-3 h-3 text-stone-500" />
                              {formatToolLabel(t.tool)}
                              {idx < m.tools!.length - 1 && (
                                <span className="ml-1.5 text-stone-300">·</span>
                              )}
                            </span>
                          ))}
                          {expandedToolMsg === m.id ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                        </button>
                        {expandedToolMsg === m.id && (
                          <pre className="mt-2 p-3 rounded-xl bg-stone-50 border border-stone-200 text-[11px] text-stone-600 overflow-x-auto max-h-56">
                            {JSON.stringify(m.tools, null, 2)}
                          </pre>
                        )}
                      </div>
                    )}

                    {/* Assistant Text */}
                    <div className="text-sm text-[#1C1917] leading-relaxed whitespace-pre-wrap">
                      {m.content
                        ? renderInlineMarkdown(m.content)
                        : streaming
                          ? "Thinking..."
                          : ""}
                    </div>

                    {/* 2-Column Dish Recommendation Cards matching reference */}
                    {m.dishes && m.dishes.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        {m.dishes.map((dish) => {
                          const isVeg = dish.veg_type === "veg";
                          const allergenBadge =
                            user.allergens.length > 0
                              ? `${user.allergens[0]} free`
                              : user.diet === "jain"
                                ? "Jain safe"
                                : "Safe pick";
                          return (
                            <div
                              key={dish.id}
                              className="rounded-2xl border border-stone-200 bg-white overflow-hidden flex flex-col"
                            >
                              {(() => {
                                const photoSrc = getSafeDishPhoto(dish.name, dish.veg_type);
                                return photoSrc ? (
                                  <img
                                    src={photoSrc}
                                    alt={dish.name}
                                    loading="lazy"
                                    className="h-32 w-full object-cover bg-[#F3F1ED]"
                                  />
                                ) : (
                                  <div className="h-32 bg-[#F3F1ED] flex items-center justify-center text-xs text-stone-400 px-3 text-center">
                                    {dish.name}
                                  </div>
                                );
                              })()}
                              <div className="p-3.5 flex-1 flex flex-col justify-between space-y-2.5">
                                <div className="space-y-1">
                                  <div className="flex items-center gap-1.5">
                                    <span
                                      className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                                        isVeg ? "bg-emerald-600" : "bg-red-600"
                                      }`}
                                    />
                                    <span className="font-semibold text-sm text-[#1C1917] truncate">
                                      {dish.name}
                                    </span>
                                  </div>
                                  <div className="text-xs text-stone-500">
                                    {dish.restaurant_name}
                                  </div>
                                  <div className="text-xs text-stone-500">
                                    ★ {dish.rating} · {dish.eta_minutes} min
                                    {dish.spice_level >= 3 ? " · Spicy" : ""}
                                  </div>
                                  <div className="pt-0.5">
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-medium capitalize">
                                      <Check className="w-3 h-3" />
                                      {allergenBadge}
                                    </span>
                                  </div>
                                </div>

                                <div className="flex items-center justify-between pt-1">
                                  <span className="font-bold text-sm text-[#1C1917]">
                                    ₹{dish.price}
                                  </span>
                                  <button
                                    onClick={() => void quickAddDish(dish.id)}
                                    className="px-3.5 py-1.5 rounded-lg bg-[#C84B0A] hover:bg-[#B03E07] text-white text-xs font-semibold transition"
                                  >
                                    Add
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
            <div ref={chatEndRef} />
          </div>

          {/* Bottom Controls: Quick Chips + Input Bar */}
          <div className="sticky bottom-0 bg-white pt-3 pb-2 space-y-2.5 border-t border-stone-100">
            {/* Mobile Cart & Order Tracker Summary Bar */}
            {(cart.items.length > 0 || latestOrder) && (
              <div className="lg:hidden rounded-2xl border border-stone-200 bg-white p-3 flex items-center justify-between shadow-xs">
                <div>
                  {cart.items.length > 0 ? (
                    <>
                      <div className="text-xs font-bold text-[#1C1917]">
                        {cart.items.reduce((s, i) => s + i.quantity, 0)} item · ₹{cart.total}
                      </div>
                      {cart.eta_minutes && (
                        <div className="text-[11px] text-stone-500">
                          {cart.eta_minutes} min
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div className="text-xs font-bold text-[#1C1917]">
                        Order {latestOrder?.id} · {latestOrder?.status}
                      </div>
                      <div className="text-[11px] text-stone-500">
                        {latestOrder?.restaurant_name} · ₹{latestOrder?.total}
                      </div>
                    </>
                  )}
                </div>
                <button
                  onClick={() => setMobileCartOpen(true)}
                  className="px-4 py-1.5 rounded-xl bg-[#C84B0A] text-white text-xs font-semibold"
                >
                  {cart.items.length > 0 ? "View cart" : "Track order"}
                </button>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {["Make it two", "Less spicy", "Under ₹200"].map((chip) => (
                <button
                  key={chip}
                  onClick={() => void sendMessage(chip)}
                  className="px-3.5 py-1.5 rounded-full border border-stone-200 bg-white hover:bg-stone-50 text-xs font-medium text-[#1C1917] transition"
                >
                  {chip}
                </button>
              ))}
            </div>

            {speechStatus !== "idle" && (
              <div className="px-3 py-2 rounded-xl bg-orange-50 border border-orange-200 text-[#1C1917] text-xs flex items-center justify-between gap-2">
                <span className="font-medium flex items-center gap-1.5">
                  <Volume2 className="w-3.5 h-3.5 text-[#C84B0A]" />
                  {speechStatus === "paused" ? "Speech paused" : "Genie is speaking..."}
                </span>
                <div className="flex items-center gap-1.5">
                  {speechStatus === "speaking" ? (
                    <button
                      type="button"
                      onClick={pauseSpeech}
                      className="px-2.5 py-1 rounded-lg bg-white border border-stone-200 hover:bg-stone-50 font-medium"
                    >
                      Pause
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={resumeSpeech}
                      className="px-2.5 py-1 rounded-lg bg-white border border-stone-200 hover:bg-stone-50 font-medium"
                    >
                      Resume
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={stopSpeech}
                    className="px-2.5 py-1 rounded-lg bg-[#C84B0A] text-white hover:bg-[#B03E07] font-medium"
                  >
                    Stop
                  </button>
                </div>
              </div>
            )}

            {voiceError && (
              <div className="px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs flex items-center justify-between gap-2">
                <span>{voiceError}</span>
                <button
                  type="button"
                  onClick={() => setVoiceError(null)}
                  className="p-0.5 rounded hover:bg-red-100"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage();
              }}
              className="flex gap-2"
            >
              <button
                type="button"
                onClick={toggleVoiceInput}
                title="Voice ordering (English / Hinglish)"
                className={`p-2.5 rounded-xl border transition ${
                  listening
                    ? "bg-red-50 border-red-300 text-red-600 animate-pulse"
                    : "bg-white border-stone-200 text-stone-500 hover:text-[#1C1917]"
                }`}
              >
                {listening ? (
                  <MicOff className="w-4 h-4" />
                ) : (
                  <Mic className="w-4 h-4" />
                )}
              </button>
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Type your order..."
                className="flex-1 px-4 py-2.5 rounded-xl border border-stone-200 bg-white text-sm text-[#1C1917] placeholder:text-stone-400 focus:outline-none focus:border-[#C84B0A]"
              />
              <button
                type="submit"
                disabled={streaming || !input.trim()}
                className="px-5 py-2.5 rounded-xl bg-[#C84B0A] hover:bg-[#B03E07] disabled:opacity-50 text-white text-sm font-semibold transition"
              >
                Send
              </button>
            </form>
          </div>
        </div>

        {/* Right: Desktop Cart & Order Lifecycle Card */}
        <aside className="hidden lg:block lg:col-span-5 xl:col-span-4 sticky top-20">
          {CartCard}
        </aside>
      </div>
      )}

      {/* Mobile Cart Drawer */}
      {mobileCartOpen && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-end lg:hidden">
          <div className="w-full bg-white rounded-t-2xl p-4 max-h-[85vh] overflow-y-auto">
            <div className="flex justify-end mb-2">
              <button
                onClick={() => setMobileCartOpen(false)}
                className="p-1.5 rounded-lg hover:bg-stone-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {CartCard}
          </div>
        </div>
      )}

      {/* Profile Edit Modal */}
      {showProfileModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleSaveProfile}
            className="w-full max-w-md bg-white border border-stone-200 rounded-2xl p-5 space-y-3 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base text-[#1C1917]">
                Profile & Dietary Guardrails
              </h3>
              <button
                type="button"
                onClick={() => setShowProfileModal(false)}
                className="p-1 rounded-lg hover:bg-stone-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2.5 text-sm">
              <label className="block">
                <span className="text-xs text-stone-500">Delivery Address</span>
                <input
                  type="text"
                  value={editAddress}
                  onChange={(e) => setEditAddress(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-stone-200"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-xs text-stone-500">Diet</span>
                  <select
                    value={editDiet}
                    onChange={(e) => setEditDiet(e.target.value as DietType)}
                    className="mt-1 w-full px-3 py-2 rounded-xl border border-stone-200"
                  >
                    <option value="veg">Veg</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-Veg</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs text-stone-500">Budget (₹)</span>
                  <input
                    type="number"
                    value={editBudget}
                    onChange={(e) => setEditBudget(Number(e.target.value))}
                    className="mt-1 w-full px-3 py-2 rounded-xl border border-stone-200"
                  />
                </label>
              </div>
              <label className="block">
                <span className="text-xs text-stone-500">
                  Allergens (comma-separated)
                </span>
                <input
                  type="text"
                  value={editAllergens}
                  onChange={(e) => setEditAllergens(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-stone-200"
                />
              </label>
            </div>
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-[#C84B0A] hover:bg-[#B03E07] text-white font-semibold text-sm"
            >
              Save Preferences
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
