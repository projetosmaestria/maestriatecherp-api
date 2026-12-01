/*
 * Trava da regra "custos e preços só por services/precos/" (api/CLAUDE.md): falha se algum código fora do
 * serviço gravar em tabela ou coluna de custo/preço. O mesmo que `node scripts/verificar_precos.js`.
 */
const { verificar } = require('../../scripts/verificar_precos');

test('nenhuma gravação de custo ou preço fora de services/precos/', () => {
	const achados = verificar();
	expect(achados.map((a) => `${a.arquivo}:${a.linha} [${a.regra}] ${a.trecho}`)).toEqual([]);
});
