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
	expect(caso('', 1)).toBe('SEM_RESPOSTA');
	expect(r.situacao({ codigo_retorno: '', recibo: '123' })).toBe('PROCESSANDO');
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

test('transmitir, consultar e imprimir: o motivo de cada bloqueio', () => {
	const testes = { codigo_retorno: '402', recibo: '1', descricao_retorno: `ok${r.MARCA_TESTES}` };
	expect(r.motivoSemTransmitir({}, 'RJ', true)).toBe('');
	expect(r.motivoSemTransmitir({}, 'SP', true)).toMatch(/SP não aceita/);
	expect(r.motivoSemTransmitir({}, 'ES', true)).toMatch(/ES não aceita/);
	expect(r.motivoSemTransmitir({ codigo_retorno: '402' }, 'RJ', true)).toMatch(/já foi autorizada/);
	expect(r.motivoSemTransmitir({ codigo_retorno: '401' }, 'RJ', true)).toMatch(/processamento/);
	expect(r.motivoSemTransmitir({ codigo_retorno: '403', recibo: '1' }, 'RJ', true)).toMatch(/Consulte a situação/);
	// Autorizada só no ambiente de testes: pode ir para a produção e ser alterada
	expect(r.motivoSemTransmitir(testes, 'RJ', true)).toBe('');
	expect(r.motivoSemTransmitir(testes, 'RJ', false)).toMatch(/já foi autorizada/);
	expect(r.motivoSemAlterar(testes)).toBe('');
	expect(r.motivoSemConsultar({ codigo_retorno: '213' })).toMatch(/recibo/);
	expect(r.motivoSemConsultar({ codigo_retorno: '213', recibo: '1' })).toBe('');
	expect(r.motivoSemImprimir({ codigo_retorno: '401', recibo: '1' })).toMatch(/depois de autorizada/);
	expect(r.motivoSemImprimir(testes)).toBe('');
});

test('o que gravar a partir do resultado do portal', () => {
	const guia = (situacao, motivos = []) => ({ codigo: '403', descricao: 'Processado com pendência', guia: { situacao, motivos } });
	expect(r.retornoDaGuia(guia('0'))).toMatchObject({ codigo: '402', autorizada: true });
	expect(r.retornoDaGuia(guia('1', [{ codigo: '213', descricao: 'Produto obrigatório', campo: 'produto' }]))).toEqual({ codigo: '213', descricao: '213 - Produto obrigatório (campo produto)', autorizada: false });
	expect(r.retornoDaGuia(guia('2', [{ codigo: '402', descricao: 'x', campo: '' }])).codigo).toBe('404');
	expect(r.retornoDaGuia(guia('4')).codigo).toBe('401');
	expect(r.retornoDaGuia({ codigo: '401', descricao: 'Lote em processamento', guia: null })).toMatchObject({ codigo: '401', autorizada: false });
	expect(r.retornoDaGuia({ codigo: '402', descricao: 'ok', guia: null })).toMatchObject({ codigo: '401', autorizada: false });
	expect(r.retornoDaGuia({ codigo: '602', descricao: 'Recibo inexistente', guia: null })).toBeNull();
});
