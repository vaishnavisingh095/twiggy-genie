export const DISH_PHOTOS: Record<string, { src: string; veg_type: string }> = {
  "Aloo Paratha": {
    "src": "/dishes/aloo-paratha.jpg",
    "veg_type": "veg"
  },
  "Bhel Puri": {
    "src": "/dishes/bhel-puri.jpg",
    "veg_type": "veg"
  },
  "Butter Chicken": {
    "src": "/dishes/butter-chicken.jpg",
    "veg_type": "nonveg"
  },
  "Chettinad Chicken": {
    "src": "/dishes/chettinad-chicken.jpg",
    "veg_type": "nonveg"
  },
  "Chicken Kathi Roll": {
    "src": "/dishes/chicken-kathi-roll.jpg",
    "veg_type": "nonveg"
  },
  "Chilli Paneer": {
    "src": "/dishes/chilli-paneer.jpg",
    "veg_type": "veg"
  },
  "Chocolate Brownie": {
    "src": "/dishes/chocolate-brownie.jpg",
    "veg_type": "egg"
  },
  "Chole Bhature": {
    "src": "/dishes/chole-bhature.jpg",
    "veg_type": "veg"
  },
  "Crab Masala": {
    "src": "/dishes/crab-masala.jpg",
    "veg_type": "nonveg"
  },
  "Dal Makhani": {
    "src": "/dishes/dal-makhani.jpg",
    "veg_type": "veg"
  },
  "Egg Biryani": {
    "src": "/dishes/egg-biryani.jpg",
    "veg_type": "egg"
  },
  "Fish Fry": {
    "src": "/dishes/fish-fry.jpg",
    "veg_type": "nonveg"
  },
  "Fruit Custard": {
    "src": "/dishes/fruit-custard.jpg",
    "veg_type": "veg"
  },
  "Gulab Jamun": {
    "src": "/dishes/gulab-jamun.jpg",
    "veg_type": "veg"
  },
  "Idli Sambar": {
    "src": "/dishes/idli-sambar.jpg",
    "veg_type": "veg"
  },
  "Jeera Rice": {
    "src": "/dishes/jeera-rice.jpg",
    "veg_type": "veg"
  },
  "Kadai Paneer": {
    "src": "/dishes/kadai-paneer.jpg",
    "veg_type": "veg"
  },
  "Medu Vada": {
    "src": "/dishes/medu-vada.jpg",
    "veg_type": "veg"
  },
  "Millet Khichdi": {
    "src": "/dishes/millet-khichdi.jpg",
    "veg_type": "veg"
  },
  "Mutton Biryani": {
    "src": "/dishes/mutton-biryani.jpg",
    "veg_type": "nonveg"
  },
  "Paneer Butter Masala": {
    "src": "/dishes/paneer-butter-masala.jpg",
    "veg_type": "veg"
  },
  "Paneer Tikka Salad": {
    "src": "/dishes/paneer-tikka-salad.jpg",
    "veg_type": "veg"
  },
  "Pani Puri": {
    "src": "/dishes/pani-puri.jpg",
    "veg_type": "veg"
  },
  "Pav Bhaji": {
    "src": "/dishes/pav-bhaji.jpg",
    "veg_type": "veg"
  },
  "Peanut Chikki": {
    "src": "/dishes/peanut-chikki.jpg",
    "veg_type": "veg"
  },
  "Prawn Curry": {
    "src": "/dishes/prawn-curry.jpg",
    "veg_type": "nonveg"
  },
  "Quinoa Salad": {
    "src": "/dishes/quinoa-salad.jpg",
    "veg_type": "veg"
  },
  "Rasmalai": {
    "src": "/dishes/rasmalai.jpg",
    "veg_type": "veg"
  },
  "Schezwan Fried Rice": {
    "src": "/dishes/schezwan-fried-rice.jpg",
    "veg_type": "veg"
  },
  "Vada Pav": {
    "src": "/dishes/vada-pav.jpg",
    "veg_type": "veg"
  },
  "Veg Hakka Noodles": {
    "src": "/dishes/veg-hakka-noodles.jpg",
    "veg_type": "veg"
  }
};

export function getBaseDishName(name: string): string {
  return name.replace(/\s*\((Regular|Large|Combo|Special|Mini|Full|Half)\)$/i, "").trim();
}

export function getSafeDishPhoto(name: string, vegType: string): string | null {
  const base = getBaseDishName(name);
  const entry = DISH_PHOTOS[base];
  if (!entry) return null;
  if (vegType === "veg" && entry.veg_type !== "veg") return null;
  return entry.src;
}
