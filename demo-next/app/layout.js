import './styles.css';

export const metadata = {
  title: 'Product dashboard · Feel',
  description: 'Trace a Next.js product dashboard from React to PostgreSQL with Feel.',
};

export default function RootLayout({ children }) {
  return <html lang="en"><body>{children}</body></html>;
}
