/*
 * Trava da regra "estoque só pela rotina única" (api/CLAUDE.md) para lotes/séries: falha se algum código fora de
 * services/estoque/movimento.js e lotes.js gravar em lote_serie_setor, mvto_lotes_series, lotes_series_movint ou
 * criar/alterar lotes_series.
 * O mesmo que `node scripts/verificar_lotes.js`.
 */
const { verificar } = require('../../scripts/verificar_lotes');

test('nenhuma gravação de lote/série fora da rotina única de estoque', () => {
	const achados = verificar();
	expect(achados.map((a) => `${a.arquivo}:${a.linha} [${a.regra}] ${a.trecho}`)).toEqual([]);
});
