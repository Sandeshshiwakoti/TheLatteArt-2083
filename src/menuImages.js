import menuItemImages from "./menuItemImages.json";

const imageForCategory = {
  "Morning Breakfast": "/menu-images/breakfast.webp",
  Noodles: "/menu-images/noodles.webp",
  "Latte Special": "/menu-images/biryani.webp",
  Pizza: "/menu-images/pizza.webp",
  Momo: "/menu-images/momo.webp",
  "Keema Noodles": "/menu-images/noodles.webp",
  Soup: "/menu-images/soup.webp",
  "Veg Snacks": "/menu-images/fries.webp",
  "Non-Veg Snacks": "/menu-images/chicken-snacks.webp",
  Sandwich: "/menu-images/sandwich.webp",
  Burger: "/menu-images/burger.webp",
  Thukpa: "/menu-images/noodles.webp",
  "Fried Rice": "/menu-images/fried-rice.webp",
  "Main Course": "/menu-images/chicken-main.webp",
  Salad: "/menu-images/salad.webp",
  Tea: "/menu-images/tea.webp",
  Smoothie: "/menu-images/smoothie.webp",
  Refresher: "/menu-images/lemonade.webp",
  Shake: "/menu-images/shake.webp",
  Mocktails: "/menu-images/mojito.webp",
  "Soft Drink": "/menu-images/soft-drink.webp",
  Lassi: "/menu-images/lassi.webp",
  "Ice Cream": "/menu-images/ice-cream.webp",
  "Bubble Tea": "/menu-images/bubble-tea.webp",
  "Espresso Based Coffee": "/menu-images/coffee.webp",
  "Blended Ice Coffee": "/menu-images/iced-coffee.webp",
  "Fresh Juice": "/menu-images/juice.webp",
  Hookah: "/menu-images/hookah.webp",
};

export function menuImageForCategory(category) {
  return imageForCategory[category] || "/menu-images/coffee.webp";
}

export function menuImageForItem(item) {
  return menuItemImages[item?.name?.trim().toLowerCase()]
    || menuImageForCategory(item?.category);
}
