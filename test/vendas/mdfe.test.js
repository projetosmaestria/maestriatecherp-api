/*
 * Testes da consulta de MDF-e (services/vendas/mdfe.js), sem banco: filtros rápidos (inclusive a busca que, no
 * desktop, anulava os demais filtros), exclusão só de não transmitido/rejeitado sem protocolo (com nova conferência
 * dentro da transação), XML só de MDF-e com protocolo, empresa liberada e banco sem a tabela.
 * Rodar: npx jest test/vendas/mdfe
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'`, transaction: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => () => criar() }));

const principal = require('../../databases/sq_principal');
const mdfes = require('../../services/vendas/mdfe');

let regras = [];
let comandos = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
beforeEach(() => {
	regras = [];
	comandos = [];
	jest.clearAllMocks();
	principal.transaction.mockImplementation(async (rotina) => rotina('t'));
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		comandos.push({ sql, repl: opcoes.replacements || {} });
		const regra = regras.find(([padrao]) => padrao.test(sql));
		let resposta = regra ? regra[1] : [];
		if (typeof resposta === 'function') resposta = resposta(opcoes.replacements || {});
		if (resposta instanceof Error) throw resposta;
		return resposta;
	});
	quando(/SHOW TABLES LIKE 'cad_mdfe'/, [{ t: 1 }]);
});

const liberada = { filialLiberada: async (f) => Number(f) === 1 };
const MDFE = (codigo, extra = {}) => ({
	codigo, filial: 1, empresa: '001 - LOJA', serie_nome: 'MD', serie_numero: '1', numero_mdfe: 100 + codigo, transacao_nome: '33 - DOC',
	situacao_mdfe: 'N', CANCELADA: 'N', ERRO_GRAV: 'N', protocolo_mdfe: 0, chave_mdfe: null, data_emissao: '2026-11-05', veiculo_placa: 'ABC-1234',
	...extra,
});
const prepararMdfes = (lista) => quando(/FROM cad_mdfe m\s+LEFT JOIN empresas e ON e.FILIAL = m.filial\s+LEFT JOIN series s ON s.CODIGO = m.serie\s+LEFT JOIN transacoes tr ON tr.FILIAL = m.filial AND tr.CODIGO = m.transacao\s+WHERE m.codigo = :codigo/,
	(r) => lista.filter((m) => m.codigo === r.codigo));
const deletes = () => comandos.filter((c) => /^DELETE/.test(c.sql)).map((c) => c.sql.replace(/ WHERE.*/, ''));

describe('filtros rápidos', () => {
	test('busca por número exato, parte da chave ou placa', () => {
		expect(mdfes.condicoesRapidas({ texto: '120' })).toEqual({ condicoes: ['m.numero_mdfe = :numero'], repl: { numero: 120 } });
		expect(mdfes.condicoesRapidas({ texto: '4123 0775 6247' }).repl).toEqual({ chave: '%412307756247%' });
		expect(mdfes.condicoesRapidas({ texto: 'rha-7c' }).repl).toEqual({ placa: '%RHA7C%' });
	});

	test('a busca vale junto com os demais filtros (no desktop ela os anulava)', () => {
		const { condicoes, repl } = mdfes.condicoesRapidas({
			texto: '120', filial: '2', data_inicial: '2026-01-01', data_final: 'x', transacao: '1-33', serie: '20', cancelada: 'N', situacoes: 'A,E,Z',
		});
		expect(condicoes).toEqual([
			'm.filial = :filial', 'm.data_emissao >= :data_inicial', 'm.filial = :transacao_filial AND m.transacao = :transacao',
			'm.serie = :serie', 'm.CANCELADA = :cancelada', 'm.situacao_mdfe IN (:situacoes)', 'm.numero_mdfe = :numero',
		]);
		expect(repl.situacoes).toEqual(['A', 'E']);
	});

	test('listagem só das empresas liberadas, mais recentes primeiro', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 0 }]);
		await mdfes.listar({}, { permitido: () => true, condicaoFiliais: ' AND m.filial IN (1)' });
		const select = comandos.find((c) => /SELECT m.codigo, m.filial/.test(c.sql));
		expect(select.sql).toMatch(/AND m\.filial IN \(1\) ORDER BY m\.data_emissao DESC, m\.codigo DESC/);
	});
});

describe('o que a tela pode oferecer', () => {
	const CHAVE = '41261211222333000181580260000000771000123456';

	test('lista: três booleanos por linha, sem devolver a chave a mais', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 3 }]);
		quando(/SELECT m.codigo, m.filial/, [
			{ codigo: 1, situacao: 'N', cancelada: 'N', tem_protocolo: 0, chave_acesso: null }, { codigo: 2, situacao: 'P', cancelada: 'N', tem_protocolo: 0, chave_acesso: CHAVE },
			{ codigo: 3, situacao: 'E', cancelada: 'N', tem_protocolo: 1, chave_acesso: CHAVE },
		]);
		const r = await mdfes.listar({}, { permitido: () => true });
		const linhas = r.registros || r.rows || r.data || r.dados;
		expect(linhas.map((l) => [l.pode_transmitir, l.pode_consultar_sefaz, l.pode_damdfe])).toEqual([[true, false, false], [false, true, false], [false, true, true]]);
		expect(linhas[1]).not.toHaveProperty('chave_acesso');
	});

	test('detalhe: os três booleanos e se a empresa usa o SysNF', async () => {
		prepararMdfes([MDFE(4, { situacao_mdfe: 'A', protocolo_mdfe: 941, chave_mdfe: CHAVE })]);
		await expect(mdfes.ler(4, liberada)).resolves.toMatchObject({ pode_transmitir: false, pode_consultar_sefaz: true, pode_damdfe: true, usa_sysnf: false });
	});
});

describe('pagamento do frete no detalhe', () => {
	const CTE = '41261211222333000181570010000000071123456780';
	beforeEach(() => {
		prepararMdfes([MDFE(4)]);
		quando(/SELECT chave_mvto codigo/, [{ codigo: 12, chave: CTE }]);
		quando(/FROM dp_principal.cad_cte C/, [{ ID_CTE: 12, NUMERO_CTE: 7, TOTAL_RECEBER: '890.00' }]);
	});
	const parcelas = (banco) => quando(/cte_parcelas P/, [{ PARCELA: 1, VALOR: '890.00', VENCIMENTO: '2027-01-10', BANCO: banco, AGENCIA: '4321' }]);

	test('sem pagamento no MDF-e: origem CTE com parcelas e conta; sem conta, nenhuma', async () => {
		parcelas('756');
		await expect(mdfes.detalhar(4, liberada)).resolves.toMatchObject({ pagamentos: [], pagamento_origem: 'CTE' });
		parcelas(null);
		await expect(mdfes.detalhar(4, liberada)).resolves.toMatchObject({ pagamentos: [], pagamento_origem: null });
	});

	test('com pagamento no MDF-e: origem MDFE, sem ler o CT-e', async () => {
		quando(/FROM dp_principal.mdfe_pagamento WHERE/, [{ id: 3, valor_contrato: '10.00', forma: 'A_VISTA', antecipa_adiantamento: 'N', alto_desempenho: 'S' }]);
		quando(/mdfe_pagamento_componente C/, [{ pagamento: 3, tipo: 'FRETE', valor: '10.00', descricao: null }]);
		await expect(mdfes.detalhar(4, liberada)).resolves.toMatchObject({ pagamento_origem: 'MDFE', pagamentos: [{ valor_contrato: 10, alto_desempenho: true, componentes: [{ tipo: 'FRETE', valor: 10 }], parcelas: [] }] });
		expect(comandos.some((c) => /cad_cte/.test(c.sql))).toBe(false);
	});

	test('banco sem as tabelas vale como sem pagamento; outra falha não', async () => {
		parcelas('756');
		const falha = (code) => quando(/FROM dp_principal.mdfe_pagamento WHERE/, Object.assign(new Error(code), { original: { code } }));
		falha('ER_NO_SUCH_TABLE');
		await expect(mdfes.detalhar(4, liberada)).resolves.toMatchObject({ pagamento_origem: 'CTE' });
		falha('ER_LOCK_WAIT_TIMEOUT');
		await expect(mdfes.detalhar(4, liberada)).rejects.toThrow('ER_LOCK_WAIT_TIMEOUT');
	});
});

describe('XML', () => {
	test('só de MDF-e com protocolo (autorizado, encerrado, cancelado ou denegado)', async () => {
		prepararMdfes([MDFE(1, { situacao_mdfe: 'R' }), MDFE(2, { situacao_mdfe: 'E', protocolo_mdfe: 941, chave_mdfe: '4123' })]);
		quando(/SELECT XML_NFE xml FROM xml_mdfe/, [{ xml: '<mdfeProc/>' }]);
		await expect(mdfes.xml(1, '', liberada)).rejects.toMatchObject({ tipo: 'sem_xml' });
		await expect(mdfes.xml(2, '', liberada)).resolves.toMatchObject({ nome: '4123-mdfe.xml', conteudo: '<mdfeProc/>' });
		await expect(mdfes.xml(2, 'cancelamento', liberada)).rejects.toThrow('não está cancelado');
	});

	test('sem XML guardado: orienta a recuperar pelo desktop', async () => {
		prepararMdfes([MDFE(2, { situacao_mdfe: 'A', protocolo_mdfe: 941 })]);
		await expect(mdfes.xml(2, '', liberada)).rejects.toThrow('Recupere o XML pelo SAX desktop');
	});

	test('empresa não liberada: 403', async () => {
		prepararMdfes([MDFE(3, { filial: 2, situacao_mdfe: 'A', protocolo_mdfe: 9 })]);
		await expect(mdfes.ler(3, liberada)).rejects.toMatchObject({ tipo: 'sem_acesso' });
	});
});

describe('exclusão', () => {
	test('encerrado ou com protocolo: nada é excluído', async () => {
		prepararMdfes([MDFE(1), MDFE(2, { situacao_mdfe: 'E', protocolo_mdfe: 941 }), MDFE(3, { situacao_mdfe: 'R', protocolo_mdfe: 5 })]);
		await expect(mdfes.excluir('1,2,3', liberada)).rejects.toMatchObject({
			tipo: 'nao_permitido', detalhes: { bloqueados: [{ codigo: 2, descricao: 'MD-102', motivo: 'Encerrado' }, { codigo: 3, descricao: 'MD-103', motivo: 'Rejeitado' }] },
		});
		expect(deletes()).toEqual([]);
	});

	test('não transmitido e rejeitado: apaga os filhos e o MDF-e, nesta ordem', async () => {
		prepararMdfes([MDFE(1), MDFE(2, { situacao_mdfe: 'R' })]);
		quando(/FOR UPDATE/, [{ codigo: 1 }, { codigo: 2 }]);
		await mdfes.excluir('1,2', liberada);
		expect(deletes()).toEqual([
			'DELETE FROM cad_mdfe_condutor', 'DELETE FROM cad_mdfe_ciot', 'DELETE FROM cad_mdfe_xml', 'DELETE FROM cad_mdfe_trajeto', 'DELETE FROM cad_mdfe_mun_descarga',
			'DELETE FROM mdfe_seguros', 'DELETE FROM xml_mdfe', 'DELETE FROM mdfe_pagamento', 'DELETE FROM cad_mdfe',
		]);
	});

	test('transmitido pelo desktop no meio do caminho: nada é apagado', async () => {
		prepararMdfes([MDFE(1), MDFE(2)]);
		quando(/FOR UPDATE/, [{ codigo: 1 }]);
		await expect(mdfes.excluir('1,2', liberada)).rejects.toThrow('a situação de algum deles mudou');
		expect(deletes()).toEqual([]);
	});

	test('tabela filha que o banco não tem é ignorada', async () => {
		prepararMdfes([MDFE(1)]);
		quando(/FOR UPDATE/, [{ codigo: 1 }]);
		quando(/DELETE FROM mdfe_seguros/, Object.assign(new Error('x'), { original: { code: 'ER_NO_SUCH_TABLE' } }));
		await mdfes.excluir('1', liberada);
		expect(deletes()).toContain('DELETE FROM cad_mdfe');
	});
});

describe('banco desatualizado', () => {
	test('sem a tabela cad_mdfe: aviso em vez de erro', async () => {
		quando(/SHOW TABLES LIKE 'cad_mdfe'/, []);
		await expect(mdfes.listar({}, { permitido: () => true })).rejects.toMatchObject({ tipo: 'sem_tabela' });
	});
});
