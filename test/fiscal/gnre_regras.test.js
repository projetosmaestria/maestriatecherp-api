/* Regras puras da guia GNRE (services/fiscal/gnre/regras.js), sem banco. */
const r = require('../../services/fiscal/gnre/regras');

const NOTA = { cli_for: 'C', cancelada: 'N', situacao_nfe: 'A', calculo: 'ICMS', valor_icms_st: 100.1, valor_difal: 30, valor_fcp: 5.25 };

test('valor da guia pelo cálculo da transação', () => {
	expect(r.valorDaGuia('ICMS', NOTA)).toBe(100.1);
	expect(r.valorDaGuia('DIFAL', NOTA)).toBe(30);
	expect(r.valorDaGuia('ICMS_FCP', NOTA)).toBe(105.35);
	expect(r.valorDaGuia('NENHUM', NOTA)).toBe(0);
});

test('nota que não gera guia responde o motivo', () => {
	expect(r.motivoSemGuia(NOTA)).toBe('');
	expect(r.motivoSemGuia({ ...NOTA, cli_for: 'F' })).toMatch(/cliente/);
	expect(r.motivoSemGuia({ ...NOTA, cancelada: 'S' })).toMatch(/cancelado/);
	expect(r.motivoSemGuia({ ...NOTA, situacao_nfe: 'C' })).toMatch(/cancelada ou denegada/);
	expect(r.motivoSemGuia({ ...NOTA, calculo: 'NENHUM' })).toMatch(/transação/);
	expect(r.motivoSemGuia({ ...NOTA, calculo: null })).toMatch(/transação/);
	expect(r.motivoSemGuia({ ...NOTA, valor_icms_st: 0 })).toMatch(/não tem valor de ICMS-ST/);
});

test('situação da guia pelo retorno do portal e o que ainda pode mudar', () => {
	const caso = (codigo_retorno, enviada = 0) => r.situacao({ codigo_retorno, enviada });
	expect(caso(null)).toBe('NAO_TRANSMITIDA');
	expect(caso('0')).toBe('NAO_TRANSMITIDA');
	expect(caso('402', 1)).toBe('AUTORIZADA');
	expect(caso('401', 1)).toBe('PROCESSANDO');
	expect(caso('403', 1)).toBe('REJEITADA');
	expect(caso('', 1)).toBe('PROCESSANDO');
	expect(r.motivoSemAlterar({ codigo_retorno: '402' })).toMatch(/autorizada/);
	expect(r.motivoSemAlterar({ codigo_retorno: '400' })).toMatch(/processamento/);
	expect(r.motivoSemAlterar({ codigo_retorno: '403', enviada: 1 })).toBe('');
});

test('referência sugerida pela emissão e competência pelo vencimento', () => {
	expect(r.referenciaDaEmissao('2026-12-24')).toEqual({ mes: 12, ano: 2026 });
	expect(r.referenciaDaEmissao('')).toEqual({ mes: null, ano: null });
	expect(r.competencia('2027-01-05')).toBe('01/2027');
	expect(r.dataValida('2026-02-30')).toBe('');
});

test('dados da guia: normaliza, completa com a base e lista os erros', () => {
	const ok = r.normalizarGuia({ receita: '3', documento: 0, periodo: '1', data_despacho: '2026-12-20' }, { tipo_imposto: 'DIFAL', mes_referencia: 12, ano_referencia: 2026, transmitir_ie: 'S' });
	expect(ok.erros).toEqual([]);
	expect(ok.dados).toEqual({ tipo_imposto: 'DIFAL', receita: 3, documento: null, produto: null, detalhamento: null, transmitir_ie: 'S', periodo: '1', mes_referencia: 12, ano_referencia: 2026, data_despacho: '2026-12-20' });
	expect(r.normalizarGuia({ tipo_imposto: 'X', periodo: '9', mes_referencia: 13, ano_referencia: 26, data_despacho: 'ontem' }).erros).toHaveLength(5);
});

test('padrões por UF: uma linha por UF', () => {
	const { linhas, erros } = r.normalizarPadroes([{ uf: 'sc', tipo_imposto: 'ICMS_FCP', receita: 2, transmitir_ie: 'S' }, { uf: 'SC' }, { uf: 'XX' }]);
	expect(linhas[0]).toEqual({ uf: 'SC', tipo_imposto: 'ICMS_FCP', transmitir_ie: 'S', receita: 2, documento: null, produto: null, detalhamento: null });
	expect(erros).toEqual(['Padrões por UF: a UF SC está repetida.', 'Padrões por UF, linha 3: escolha a UF.']);
	expect(r.normalizarPadroes(undefined)).toEqual({ linhas: [], erros: [] });
});
