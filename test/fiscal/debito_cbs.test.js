/*
 * Débitos de CBS — partes sem banco: leitura do XML dos documentos emitidos (NF-e, NFC-e, CT-e e NFS-e nacional), arquivo
 * de débitos da Receita, situação do documento (regra pura e o CASE do SQL), período coberto, histórico e cliente da
 * Receita contra o simulador do demo (cota separada dos créditos).
 * Rodar: npx jest test/fiscal/debito_cbs
 */
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste', chave: () => 'teste', porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../services/fiscal/dfe/banco', () => ({ consultar: jest.fn(), executar: jest.fn(), inserir: jest.fn(), emTransacao: jest.fn(), escape: (v) => `'${v}'` }));
const PASTA = '../../services/fiscal/debito_cbs';
const { lerProprio, daChave } = require(`${PASTA}/leitura`);
const { lerDebitos } = require(`${PASTA}/arquivos`);
const regras = require(`${PASTA}/regras`);
const { montar, fonte } = require(`${PASTA}/sincronizacao`);
const receita = require(`${PASTA}/receita`);
const oficial = require(`${PASTA}/oficial`);
const catalogo = require(`${PASTA}/catalogo`);
const { compilar } = require('../../utils/filtro_avancado');
const cliente = require('../../services/fiscal/credito_ibscbs/cliente');
const simulada = require('../../demo/receita_cbs_simulada');

const BASE = '11222333';
const CNPJ = '11222333000144';
const CHAVE = `4226${'12'}${CNPJ}55001${'000000123'}1${'12345678'}0`;
const CHAVE_NFCE = `4226${'12'}${CNPJ}65002${'000000045'}1${'12345678'}0`;
const CHAVE_CTE = `4226${'12'}${CNPJ}57001${'000000077'}1${'12345678'}0`;
// NFS-e nacional: município (7), ambiente (1), tipo de inscrição (1), CNPJ (14), número (13), ano e mês (4), código (9), DV (1)
const CHAVE_NFSE = `4205407${'1'}${'2'}${CNPJ}${'0000000000099'}${'2612'}${'123456789'}${'5'}`;

const nfe = ({ chave = CHAVE, mod = '55', dest = `<dest><CNPJ>99888777000166</CNPJ><xNome>Cliente Exemplo Ltda</xNome></dest>`, cbs = '27.00', fin = 1 } = {}) => `<?xml version="1.0"?><nfeProc><NFe><infNFe Id="NFe${chave}">
	<ide><mod>${mod}</mod><serie>1</serie><nNF>123</nNF><dhEmi>2026-12-05T10:00:00-03:00</dhEmi><finNFe>${fin}</finNFe></ide><emit><CNPJ>${CNPJ}</CNPJ><xNome>Empresa</xNome><CRT>3</CRT></emit>${dest}
	<det nItem="1"><prod><xProd>Item</xProd><vProd>3000.00</vProd></prod><imposto><IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib><gIBSCBS><vBC>3000</vBC><gIBSUF><pIBSUF>0.1</pIBSUF><vIBSUF>3.00</vIBSUF></gIBSUF><gCBS><pCBS>0.9</pCBS><vCBS>${cbs}</vCBS></gCBS></gIBSCBS></IBSCBS></imposto></det>
	<total><ICMSTot><vNF>3000.00</vNF></ICMSTot><IBSCBSTot><gIBS><gIBSUF><vIBSUF>3.00</vIBSUF></gIBSUF></gIBS><gCBS><vCBS>${cbs}</vCBS></gCBS></IBSCBSTot></total></infNFe></NFe></nfeProc>`;

describe('XML dos documentos emitidos', () => {
	test('NF-e: CBS do total e o destinatário', () => {
		expect(lerProprio(nfe())).toMatchObject({ modelo: '55', chave: CHAVE, numero: '123', cbs: 27, destinatarioDoc: '99888777000166', destinatarioNome: 'Cliente Exemplo Ltda', valor: 3000, emissao: '2026-12-05', finalidade: 1 });
	});
	test('NFC-e sem destinatário', () => {
		expect(lerProprio(nfe({ chave: CHAVE_NFCE, mod: '65', dest: '' }))).toMatchObject({ modelo: '65', destinatarioDoc: '', destinatarioNome: '', cbs: 27 });
	});
	test('CT-e: o tomador indicado em toma3', () => {
		const d = lerProprio(`<cteProc><CTe><infCte Id="CTe${CHAVE_CTE}"><ide><mod>57</mod><serie>1</serie><nCT>77</nCT><dhEmi>2026-12-01T08:00:00-03:00</dhEmi><toma3><toma>0</toma></toma3></ide>
			<emit><CNPJ>${CNPJ}</CNPJ><xNome>Transportes</xNome></emit><rem><CNPJ>55444333000122</CNPJ><xNome>Remetente SA</xNome></rem><dest><CNPJ>66555444000133</CNPJ><xNome>Destino</xNome></dest>
			<vPrest><vTPrest>200.00</vTPrest></vPrest><imp><IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib><gIBSCBS><vBC>200</vBC><gIBSUF><vIBSUF>0.20</vIBSUF></gIBSUF><gCBS><pCBS>0.9</pCBS><vCBS>1.80</vCBS></gCBS></gIBSCBS></IBSCBS></imp></infCte></CTe></cteProc>`);
		expect(d).toMatchObject({ modelo: '57', numero: '77', cbs: 1.8, destinatarioDoc: '55444333000122', destinatarioNome: 'Remetente SA' });
	});
	test('NFS-e nacional: CBS do totCIBS e o tomador da DPS', () => {
		const d = lerProprio(`<NFSe><infNFSe Id="NFS${CHAVE_NFSE}"><nNFSe>99</nNFSe><emit><CNPJ>${CNPJ}</CNPJ></emit><valores><vLiq>1000.00</vLiq></valores>
			<DPS><infDPS><dhEmi>2026-12-10T09:00:00-03:00</dhEmi><serie>900</serie><toma><CNPJ>99888777000166</CNPJ><xNome>Tomador Ltda</xNome></toma></infDPS></DPS>
			<IBSCBS><valores><vBC>1000</vBC></valores><totCIBS><vTotNF>1010.00</vTotNF><gIBS><vIBSTot>1.00</vIBSTot></gIBS><gCBS><vCBS>9.00</vCBS></gCBS></totCIBS></IBSCBS></infNFSe></NFSe>`);
		expect(d).toMatchObject({ modelo: '91', chave: CHAVE_NFSE, numero: '99', cbs: 9, valor: 1000, emissao: '2026-12-10', destinatarioNome: 'Tomador Ltda', temIbsCbs: true });
	});
	test('chave: emitente, modelo e número', () => {
		expect(daChave(CHAVE)).toMatchObject({ emitenteDoc: CNPJ, modelo: '55', numero: '123', serie: '1' });
		expect(daChave(CHAVE_NFSE)).toMatchObject({ emitenteDoc: CNPJ, modelo: '91', numero: '99' });
		expect(daChave('PUC123')).toMatchObject({ emitenteDoc: '', modelo: null });
	});
});

describe('documento do MaestriaTech', () => {
	const nota = { codigo: 10, filial: 1, base: BASE, chave: CHAVE, modelo: '55', numero: '123', serie: '1', emissao: '2026-12-05', valor: 3000, cancelada: 'N', pessoa_doc: '99.888.777/0001-66', pessoa: 'Cadastro' };
	test('com o XML: CBS e destinatário do XML', () => {
		expect(montar(nota, 'NF', nfe(), 26.9)).toMatchObject({ ORIGEM_LINHA: 'SAX', NOTA: 10, CTE: null, ORIGEM_XML: 'NOTA_LANCADA', DESTACADO_CBS: 27, SAX_CBS: 26.9, DESTINATARIO_NOME: 'Cliente Exemplo Ltda', TEM_IBSCBS: 'S' });
	});
	test('XML de outro documento não vale (fica sem XML, com os dados do cadastro)', () => {
		expect(montar(nota, 'NF', nfe({ chave: CHAVE_NFCE }))).toMatchObject({ ORIGEM_XML: 'SEM_XML', DESTACADO_CBS: 0, DESTINATARIO_NOME: 'Cadastro', DESTINATARIO_DOC: '99888777000166', SAX_CBS: null });
	});
	test('as três fontes trazem o cancelamento (montar depende dele)', () => {
		const e = { cte: true, nfse: true, nota: true, tabelas: true };
		['NF', 'NFSE', 'CTE'].forEach((nome) => expect(fonte(nome, e).campos).toMatch(/ cancelada$/));
		expect(fonte('NFSE', e).campos).toContain("SITUACAO_NFSE = 'C'");
	});
	test('CT-e liga pelo cad_cte e cancelada vira S', () => {
		expect(montar({ ...nota, chave: CHAVE_CTE, modelo: '57', cancelada: 'S' }, 'CTE', null)).toMatchObject({ NOTA: null, CTE: 10, CANCELADO: 'S', ORIGEM_XML: 'SEM_XML' });
	});
});

describe('arquivo de débitos da Receita', () => {
	const arquivo = (extra = {}) => ({
		tiqueteSolicitacao: 't', ni: BASE, niConsumidor: CNPJ, geradoEm: '2026-12-20T10:00:00Z',
		apuracao: [{ pa: '12/2026', debitos: [
			{ origem: 0, documento: 55, chave: CHAVE, emissao: '2026-12-05T13:00:00Z', registro: '2026-12-05T13:05:00Z', atualizacao: '2026-12-19T12:00:00Z', cbs: { apurado: 27, extinto: 20, saldoDevedor: 7 } },
			{ origem: 21, documento: 55, chave: CHAVE_NFCE, cbs: { apurado: 3, excedente: 1, saldoDevedor: 0 } },
		] }], ...extra,
	});
	test('valores, períodos e zeros omitidos', () => {
		const r = lerDebitos(JSON.stringify(arquivo()), BASE);
		expect(r.geradoEm).toBe('2026-12-20 07:00:00');
		expect(r.registros[0]).toMatchObject({ chave: CHAVE, periodo: '2026-12-01', origem: 0, modelo: '55', apurado: 27, extinto: 20, saldoDevedor: 7, suspenso: 0, inexigivel: 0, emissao: '2026-12-05 10:00:00', emitenteDoc: CNPJ });
		expect(r.registros[1]).toMatchObject({ origem: 21, excedente: 1 });
	});
	test('outro CNPJ e período inválido são recusados', () => {
		expect(() => lerDebitos(arquivo({ ni: '99999999' }), BASE)).toThrow(/outro CNPJ/);
		expect(() => lerDebitos(arquivo({ apuracao: [{ pa: '13/2026', debitos: [] }] }), BASE)).toThrow(/Período de apuração inválido/);
		expect(() => lerDebitos('{', BASE)).toThrow(/JSON válido/);
	});
});

describe('situação do documento', () => {
	const s = (o) => regras.situacao({ origemLinha: 'SAX', cancelado: false, origemXml: 'NOTA_LANCADA', destacado: 27, coberto: true, informado: true, temNormal: true, apurado: 27, excedente: 0, saldo: 0, ...o });
	test.each([
		[{}, 'CONFERE'],
		[{ apurado: 27.04 }, 'CONFERE'],
		[{ apurado: 30 }, 'VALOR_DIFERENTE'],
		[{ excedente: 2 }, 'INCONSISTENCIA'],
		[{ cancelado: true, saldo: 27 }, 'CANCELADA_COM_DEBITO'],
		[{ cancelado: true, saldo: 0 }, 'CANCELADA'],
		[{ informado: false }, 'FALTA_NA_RECEITA'],
		[{ informado: false, coberto: false }, 'NAO_CONSULTADO'],
		[{ informado: false, destacado: 0 }, 'SEM_CBS'],
		[{ origemXml: 'SEM_XML', apurado: 99 }, 'SEM_XML'],
		[{ origemLinha: 'RECEITA' }, 'NAO_EMITIDA_SAX'],
		[{ origemLinha: 'RECEITA', temNormal: false }, 'AJUSTE_RECEITA'],
	])('%j → %s', (o, esperada) => expect(s(o)).toBe(esperada));
	test('a justificativa vale só para a situação justificada', () => {
		expect(regras.justificado({ justificado: true, justificadoSituacao: 'VALOR_DIFERENTE', situacao: 'VALOR_DIFERENTE' })).toBe(true);
		expect(regras.justificado({ justificado: true, justificadoSituacao: 'VALOR_DIFERENTE', situacao: 'CANCELADA_COM_DEBITO' })).toBe(false);
	});
	test('o CASE do SQL tem todas as situações da regra pura', () => {
		const sql = catalogo.expressoes().situacao;
		Object.keys(regras.SITUACOES).forEach((k) => expect(sql).toContain(`'${k}'`));
	});
	test('origem com o nome da Receita', () => {
		expect(regras.rotuloOrigem(21)).toBe('Devolução, débito recolhido pelo adquirente');
		expect(regras.ORIGENS[56][0]).toBe('DEVOLUCAO_PERECIMENTO_TRANSPORTE_CIF_POR_CREDITO_PIS_COFINS');
		expect(regras.rotuloOrigem(99)).toBe('Origem 99');
	});
});

describe('catálogos', () => {
	test('filtro avançado compila situação, ajuste e "pendente"', () => {
		const c = compilar(JSON.stringify({ op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['VALOR_DIFERENTE'] }, { campo: 'ajuste', operador: 'em', valor: ['21', '30'] }, { campo: 'pendente', operador: 'sim' }] }), catalogo.campos(), { permitido: () => true });
		expect(c.sql).toMatch(/OA\.ORIGEM IN/);
	});
	test('colunas fixas e padrão', () => {
		const col = catalogo.colunas();
		expect(Object.keys(col).filter((k) => col[k].fixa)).toEqual(['destinatario', 'situacao']);
		Object.entries(col).forEach(([k, c]) => { if (c.ordem) expect(catalogo.ordenacoes()[c.ordem]).toBeDefined(); else expect(k).toBeTruthy(); });
	});
});

describe('período coberto e histórico', () => {
	test('primeira busca cobre do dia 1º do mês até ontem; depois, no máximo 8 dias para trás', () => {
		expect(receita.cobertura('2026-12-20', null)).toEqual({ de: '2026-12-01', ate: '2026-12-19' });
		expect(receita.cobertura('2026-12-20', '2026-12-18')).toEqual({ de: '2026-12-18', ate: '2026-12-19' });
		expect(receita.cobertura('2026-12-20', '2026-12-01')).toEqual({ de: '2026-12-12', ate: '2026-12-19' });
		expect(receita.cobertura('2026-12-20', '2026-08-01')).toEqual({ de: '2026-12-01', ate: '2026-12-19' });
	});
	test('histórico só quando um valor muda; posição mais antiga não substitui a gravada', () => {
		const atual = { APURADO: 27, EXTINTO: 0, SALDO_DEVEDOR: 27, EXCEDENTE: 0, INEXIGIVEL: 0, SUSPENSO: 0, PGTO_ANTECIPADO: 0, ATUAL: '2026-12-19 09:00:00' };
		const r = { apurado: 27, extinto: 0, saldoDevedor: 27, excedente: 0, inexigivel: 0, suspenso: 0, pgtoAntecipado: 0, atualizacao: '2026-12-20 09:00:00' };
		expect(oficial.mudou(atual, r)).toBe(false);
		expect(oficial.mudou(atual, { ...r, extinto: 27, saldoDevedor: 0 })).toBe(true);
		expect(oficial.mudou(null, r)).toBe(true);
		expect(oficial.maisNovo(atual, r)).toBe(true);
		expect(oficial.maisNovo(atual, { ...r, atualizacao: '2026-12-18 09:00:00' })).toBe(false);
	});
});

describe('cliente da Receita (simulador)', () => {
	let servidor; let env;
	const credencial = () => ({ id: 'demo-1', segredo: 'segredo-demo', ambiente: 'PRODUCAO_RESTRITA', chave: Math.random().toString() });
	const dados = { [BASE]: [{ pa: '12/2026', creditos: [] }], debitos: { [BASE]: [{ pa: '12/2026', debitos: [{ origem: 0, documento: 55, chave: CHAVE, cbs: { apurado: 27, saldoDevedor: 27 } }] }] } };
	beforeAll((pronto) => { servidor = simulada.criar({ dados, segundos: 0, limite: 1 }); servidor.listen(0, '127.0.0.1', () => { env = { CBS_URL_API: `http://127.0.0.1:${servidor.address().port}` }; pronto(); }); });
	afterAll((pronto) => { servidor.close(() => pronto()); });
	test('débitos: solicita, baixa o arquivo próprio; a cota é separada da dos créditos', async () => {
		const c = credencial();
		const { tiquete } = await cliente.solicitarDebitos(c, BASE, { env });
		const arquivo = JSON.parse(await cliente.baixar(c, tiquete, { env }));
		expect(lerDebitos(arquivo, BASE).registros).toEqual([expect.objectContaining({ chave: CHAVE, apurado: 27, saldoDevedor: 27 })]);
		await expect(cliente.solicitarDebitos(c, BASE, { env })).rejects.toThrow(/limite de solicitações do dia/);
		const creditos = await cliente.solicitarCreditos(c, BASE, { env });
		expect(JSON.parse(await cliente.baixar(c, creditos.tiquete, { env })).apuracao).toEqual([{ pa: '12/2026', creditos: [] }]);
	});
});
