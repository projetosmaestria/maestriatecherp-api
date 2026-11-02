/*
 * Trava da regra "baixa de títulos e caixa só pelo serviço único" (api/CLAUDE.md): falha se algum código fora de
 * services/financeiro/baixa/ e services/financeiro/caixa_balcao.js gravar baixa, vínculo de baixa ou movimento de caixa.
 * O mesmo que `node scripts/verificar_baixas.js`.
 */
const { verificar } = require('../../scripts/verificar_baixas');

test('nenhuma gravação de baixa ou de caixa fora do serviço único', () => {
	const achados = verificar();
	expect(achados.map((a) => `${a.arquivo}:${a.linha} [${a.regra}] ${a.trecho}`)).toEqual([]);
});
