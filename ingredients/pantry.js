export const foods = Object.freeze({
  flour: {name:'面粉', english:'Flour', unit:'g'},
  water: {name:'清水', english:'Water', unit:'g'},
  greens: {name:'青菜', english:'Leafy greens', unit:'g'},
  tofu: {name:'豆腐', english:'Tofu', unit:'g'},
  oil: {name:'植物油', english:'Vegetable oil', unit:'g'},
  vinegar: {name:'米醋', english:'Rice vinegar', unit:'g'},
  ginger: {name:'姜', english:'Ginger', unit:'g'},
});

const lot = (id, food, received, grams) => ({id, food, received, grams});

export const stock = [
  lot('F-A','flour',1,280), lot('F-B','flour',3,700),
  lot('W-A','water',1,600), lot('W-B','water',2,900),
  lot('G-A','greens',2,300), lot('G-B','greens',4,900),
  lot('T-A','tofu',1,240), lot('T-B','tofu',3,600),
  lot('O-A','oil',1,120), lot('O-B','oil',2,200),
  lot('V-A','vinegar',2,90), lot('V-B','vinegar',4,110),
  lot('J-A','ginger',1,60), lot('J-B','ginger',3,80),
];

export function title(food) {
  return foods[food]?.name ?? food;
}

export function catalog() {
  return Object.entries(foods).map(([id, about]) => ({id,...about}));
}
