/** Writes a site from its description, as a model would, with things a model should not have said. For the tests (ADR 0157). */
interface Input {
  description: string;
  name: string;
  before?: { pages: unknown[] };
  changes?: string[];
  styles: { id: string }[];
  pictures: { id: string }[];
}

export const actions = {
  async site(input: Input) {
    if (input.description.includes('refuse')) throw new Error('Add a provider first');
    const last = input.changes?.at(-1);
    return {
      site: {
        style: 'Studio',
        palette: last ? 'forest' : 'honey',
        footer: input.name,
        button: 'Order a cake',
        to: 'contact',
        phone: '0722 123 456',
        email: 'made-up@example.com',
        street: 'Strada Inventată 9',
        city: 'Cluj',
        pages: [
          {
            slug: 'home',
            title: 'Home',
            description: 'A family bakery in Cluj.',
            menu: true,
            sections: [
              { part: 'hero', title: last ?? 'Bread worth waking up for', text: 'Sourdough, pies and cakes, baked every night in Cluj.', button: 'See what we bake', to: 'baking', picture: 'restaurant-table', items: [] },
              { part: 'features', title: 'Why us', text: '', button: '', to: '', picture: '', items: [{ title: 'Baked at night', text: 'Fresh when we open.', icon: 'clock' }, { title: 'Known', text: 'More than 500 loaves a day.', icon: 'nonsense' }] },
              { part: 'testimonials', title: 'Loved', text: '', button: '', to: '', picture: '', items: [{ title: 'Maria', text: 'The best bread!', icon: '' }] },
              { part: 'hours', title: 'Opening hours', text: '', button: '', to: '', picture: '', items: [{ title: 'Monday to Saturday', text: '07:00–19:00', icon: '' }, { title: 'Sunday', text: '10:00–14:00', icon: '' }] },
            ],
          },
          {
            slug: 'baking',
            title: 'What we bake',
            description: 'Bread, pies and cakes to order.',
            menu: true,
            sections: [
              { part: 'services', title: 'From our oven', text: '', button: '', to: '', picture: '', items: [{ title: 'Sourdough bread', text: 'Flour, water, salt and time.', icon: '' }] },
              { part: 'prices', title: 'Prices', text: '', button: '', to: '', picture: '', items: [{ title: 'Birthday cake', text: '250 lei', icon: '' }] },
              { part: 'action', title: 'A cake for Saturday?', text: 'Tell us how many you are.', button: 'Order', to: 'nowhere', picture: '', items: [] },
            ],
          },
          { slug: 'contact', title: 'Contact', description: 'How to reach us.', menu: true, sections: [{ part: 'contact', title: 'Come by', text: 'Or call us.', button: '', to: '', picture: '', items: [] }] },
        ],
      },
    };
  },
};
