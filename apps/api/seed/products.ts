import type { CreateProductDTO } from '@webshop/contracts'

export type DemoProduct = Omit<CreateProductDTO, 'slug' | 'imageIds' | 'isActive'> & { image: string; soldTo?: { rating: number; comment: string } }

/** Products that do not exist, so that a new installation has something to show. Prices are in cents. */
export const DEMO_PRODUCTS: DemoProduct[] = [
  {
    name: 'Canvas Hiking Backpack', image: 'hiking-backpack.jpg', brand: 'Karst', category: 'Bags', price: 8_900, stock: 14,
    description: 'A 28-liter backpack for a day in the hills.\n\nPadded straps and a ventilated back carry the weight, and two side pockets hold a bottle each.\n\n- Volume: 28 liters\n- Weight: 1.1 kg\n- Water-repellent fabric',
    soldTo: { rating: 5, comment: 'Three long walks so far, one of them in the rain. Everything inside stayed dry.' },
  },
  {
    name: 'Leather Strap Watch', image: 'leather-watch.jpg', brand: 'Orsa', category: 'Accessories', price: 14_900, stock: 6,
    description: 'A quiet watch with a white dial and a black leather strap.\n\n- Case: 38 mm, stainless steel\n- Quartz movement\n- Water resistant to 3 bar',
    soldTo: { rating: 4, comment: 'Looks as good as in the picture. The strap needed a week to become soft.' },
  },
  {
    name: 'Yellow Sunglasses', image: 'yellow-sunglasses.jpg', brand: 'Lido', category: 'Accessories', price: 3_900, stock: 32,
    description: 'Light plastic frame, dark lenses, full UV protection.\n\n- UV 400\n- Category 3 lenses\n- Comes with a cloth bag',
  },
  {
    name: 'Spring-Arm Lamp', image: 'spring-arm-lamp.jpg', brand: 'Volta', category: 'Lighting', price: 11_900, stock: 8,
    description: 'Three springs hold this lamp exactly where you put it.\n\n- Reach: 90 cm\n- Socket: E27, bulb not included\n- Heavy base, so it does not tip over',
    soldTo: { rating: 5, comment: 'Finally a lamp that stays where I leave it.' },
  },
  {
    name: 'Tall Reading Lamp', image: 'reading-lamp.jpg', brand: 'Volta', category: 'Lighting', price: 5_900, stock: 3,
    description: 'A slim lamp for the desk or next to the bed.\n\n- Height: 52 cm\n- Socket: E14, bulb not included',
  },
  {
    name: 'Dark Oak Dining Chair', image: 'dining-chair.jpg', brand: 'Tisza', category: 'Furniture', price: 18_900, stock: 12,
    description: 'Solid oak with a bent back, oiled by hand.\n\n- Seat height: 46 cm\n- Carries up to 130 kg\n- Delivered assembled',
  },
  {
    name: 'Wicker Storage Basket', image: 'wicker-basket.jpg', brand: 'Tisza', category: 'Furniture', price: 4_500, stock: 20,
    description: 'Woven from willow, for blankets, toys or firewood.\n\n- 45 × 30 × 28 cm\n- No two are exactly the same',
  },
  {
    name: 'Spiral Notebook', image: 'spiral-notebook.jpg', brand: 'Margo', category: 'Office', price: 1_290, stock: 85,
    description: 'Blank pages that lie flat.\n\n- A5, 120 pages\n- 100 g/m² paper, good for fountain pens',
    soldTo: { rating: 4, comment: 'Good paper. I would like a version with a grid.' },
  },
  {
    name: 'Compact Film Camera', image: 'film-camera.jpg', brand: 'Orsa', category: 'Photo', price: 24_900, stock: 2,
    description: 'A 35 mm camera from the sixties, cleaned, tested and ready for a roll of film.\n\n- Fixed 28 mm lens\n- Light meter works\n- One year of warranty',
  },
  {
    name: 'Porcelain Teapot', image: 'porcelain-teapot.jpg', brand: 'Kobalt', category: 'Kitchen', price: 7_900, stock: 0,
    description: 'White porcelain with a blue pattern, for about four cups.\n\n- 0.9 liters\n- Wash it by hand',
  },
  {
    name: 'Glazed Mug', image: 'glazed-mug.jpg', brand: 'Kobalt', category: 'Kitchen', price: 2_400, stock: 26,
    description: 'Thrown and glazed by hand, so the pattern is different on every mug.\n\n- 0.35 liters\n- Dishwasher safe',
  },
  {
    name: 'White Mugs, Set of Two', image: 'white-mugs.jpg', brand: 'Kobalt', category: 'Kitchen', price: 2_900, stock: 40,
    description: 'Two plain mugs with a thick wall that keeps coffee warm.\n\n- 0.4 liters each\n- Dishwasher and microwave safe',
  },
  {
    name: 'Stoneware Mug', image: 'stoneware-mug.jpg', brand: 'Kobalt', category: 'Kitchen', price: 1_900, stock: 48,
    description: 'Gray stoneware with a rough outside and a smooth rim.\n\n- 0.3 liters\n- Dishwasher and microwave safe',
    soldTo: { rating: 5, comment: 'My favorite mug. I ordered three more.' },
  },
]
