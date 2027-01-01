export async function fetchProducts(signal) {
  const response = await fetch('/api/products', { signal });
  if (!response.ok) throw new Error('Could not load the product catalog.');
  return response.json();
}
