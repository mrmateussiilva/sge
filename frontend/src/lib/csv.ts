/**
 * Excel e LibreOffice executam células que começam com = + - @ (injeção de fórmula).
 * Textos livres (nomes, razão social...) ganham um apóstrofo na frente para virarem texto puro.
 */
export function campoCSV(valor: string | number | null | undefined): string {
  let texto = String(valor ?? '')
  if (/^[=+\-@\t\r]/.test(texto)) texto = `'${texto}`
  return `"${texto.replace(/"/g, '""')}"`
}
