/*
 * Créditos de CBS/IBS — partes sem banco: leitura do XML, classificação do documento, itens sem direito, arquivos da
 * Receita (CBS) e do Comitê Gestor (IBS), período coberto e cliente da Receita contra o simulador do demo.
 * Rodar: npx jest test/fiscal/credito_ibscbs
 */
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste', chave: () => 'teste', porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../services/fiscal/dfe/banco', () => ({ consultar: jest.fn(), executar: jest.fn(), inserir: jest.fn(), emTransacao: jest.fn(), escape: (v) => `'${v}'` }));
const zlib = require('zlib');
const PASTA = '../../services/fiscal/credito_ibscbs';
const { lerDocumento } = require(`${PASTA}/leitura`);
const { classificar, casarItens } = require(`${PASTA}/regras`);
const { montar } = require(`${PASTA}/sincronizacao`);
const arquivos = require(`${PASTA}/arquivos`);
const receita = require(`${PASTA}/receita`);
const cliente = require(`${PASTA}/cliente`);
const catalogo = require(`${PASTA}/catalogo`);
const simulada = require('../../demo/receita_cbs_simulada');

const BASE = '11222333';
const CHAVE = `4226${'12'}${'99888777000166'}55001${'000000123'}1${'12345678'}0`;
const item = (n, valor, cst, cbs, ibs) => `<det nItem="${n}"><prod><xProd>Item ${n}</xProd><vProd>${valor}</vProd></prod><imposto><IBSCBS><CST>${cst}</CST><cClassTrib>${cst}001</cClassTrib>${
	cbs === null ? '' : `<gIBSCBS><vBC>${valor}</vBC><gIBSUF><pIBSUF>0.1</pIBSUF><vIBSUF>${ibs}</vIBSUF></gIBSUF><gIBSMun><pIBSMun>0</pIBSMun><vIBSMun>0.00</vIBSMun></gIBSMun><vIBS>${ibs}</vIBS><gCBS><pCBS>0.9</pCBS><vCBS>${cbs}</vCBS></gCBS></gIBSCBS>`}</IBSCBS></imposto></det>`;
const nfe = ({ itens, total = null, fin = 1, debito = '', credito = '', ref = [], emit = '99888777000166', dest = '11222333000144', chave = CHAVE }) => `<?xml version="1.0"?><nfeProc><NFe><infNFe Id="NFe${chave}"><ide><mod>55</mod><serie>1</serie><nNF>123</nNF>
	<dhEmi>2026-12-05T10:00:00-03:00</dhEmi><finNFe>${fin}</finNFe>${debito ? `<tpNFDebito>${debito}</tpNFDebito>` : ''}${credito ? `<tpNFCredito>${credito}</tpNFCredito>` : ''}${ref.map((r) => `<NFref><refNFe>${r}</refNFe></NFref>`).join('')}</ide><emit><CNPJ>${emit}</CNPJ><xNome>Fornecedor</xNome><CRT>3</CRT></emit>
	<dest><CNPJ>${dest}</CNPJ></dest>${itens.join('')}<total><ICMSTot><vNF>1500.00</vNF></ICMSTot>${total ? `<IBSCBSTot><vBCIBSCBS>1500</vBCIBSCBS><gIBS><gIBSUF><vIBSUF>${total.ibs}</vIBSUF></gIBSUF><gIBSMun><vIBSMun>0.00</vIBSMun></gIBSMun></gIBS><gCBS><vCBS>${total.cbs}</vCBS></gCBS></IBSCBSTot>` : ''}</total></infNFe></NFe></nfeProc>`;
const doc = (o) => lerDocumento(nfe(o));
const UM = [item(1, '1000.00', '000', '9.00', '1.00')];

describe('leitura do XML', () => {
	test('usa o total da nota e, sem ele, a soma dos itens', () => {
		const itens = [item(1, '1000.00', '000', '9.00', '1.00'), item(2, '500.00', '000', '4.50', '0.50')];
		expect(doc({ itens, total: { cbs: '13.51', ibs: '1.50' } })).toMatchObject({ cbs: 13.51, ibsUf: 1.5, temIbsCbs: true, chave: CHAVE, numero: '123', regime: 3, emissao: '2026-12-05' });
		expect(doc({ itens })).toMatchObject({ cbs: 13.5, ibsUf: 1.5 });
	});
	test('CT-e', () => {
		const d = lerDocumento(`<cteProc><CTe><infCte Id="CTe${CHAVE}"><ide><mod>57</mod><serie>1</serie><nCT>77</nCT><dhEmi>2026-12-01T08:00:00-03:00</dhEmi></ide><emit><CNPJ>99888777000166</CNPJ><xNome>Transportadora</xNome></emit>
			<vPrest><vTPrest>200.00</vTPrest></vPrest><imp><IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib><gIBSCBS><vBC>200</vBC><gIBSUF><vIBSUF>0.20</vIBSUF></gIBSUF><gCBS><pCBS>0.9</pCBS><vCBS>1.80</vCBS></gCBS></gIBSCBS></IBSCBS></imp></infCte></CTe></cteProc>`);
		expect(d).toMatchObject({ modelo: '57', numero: '77', cbs: 1.8, ibsUf: 0.2, valor: 200 });
	});
	test('CST 800 (transferência de crédito) entra no destacado, também por fora do total', () => {
		const transf = '<det nItem="2"><prod><xProd>Crédito transferido</xProd><vProd>0</vProd></prod><imposto><IBSCBS><CST>800</CST><cClassTrib>800001</cClassTrib><gTransfCred><vIBS>2.00</vIBS><vCBS>18.00</vCBS></gTransfCred></IBSCBS></imposto></det>';
		expect(doc({ itens: [...UM, transf], total: { cbs: '9.00', ibs: '1.00' } })).toMatchObject({ cbs: 27, ibsUf: 3 });
		expect(doc({ itens: [...UM, transf] })).toMatchObject({ cbs: 27, ibsUf: 3 });
	});
	test('crédito presumido do item (o de condição suspensiva não conta)', () => {
		const presumido = (cbs, ibs) => `<det nItem="1"><prod><xProd>Soja</xProd><vProd>1000.00</vProd></prod><imposto><IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib><gIBSCBS><vBC>0</vBC><gIBSUF><pIBSUF>0</pIBSUF><vIBSUF>0</vIBSUF></gIBSUF><gIBSMun><pIBSMun>0</pIBSMun><vIBSMun>0</vIBSMun></gIBSMun><vIBS>0</vIBS><gCBS><pCBS>0</pCBS><vCBS>0</vCBS></gCBS></gIBSCBS>
			<gCredPresOper><vBCCredPres>1000</vBCCredPres><cCredPres>1</cCredPres><gIBSCredPres><pCredPres>0.1</pCredPres>${ibs}</gIBSCredPres><gCBSCredPres><pCredPres>0.9</pCredPres>${cbs}</gCBSCredPres></gCredPresOper></IBSCBS></imposto></det>`;
		expect(doc({ itens: [presumido('<vCredPres>9.00</vCredPres>', '<vCredPres>1.00</vCredPres>')] })).toMatchObject({ presumidoCbs: 9, presumidoIbs: 1, cbs: 0 });
		expect(doc({ itens: [presumido('<vCredPresCondSus>9.00</vCredPresCondSus>', '<vCredPresCondSus>1.00</vCredPresCondSus>')] })).toMatchObject({ presumidoCbs: 0, presumidoIbs: 0 });
	});
	test('outro XML é recusado', () => expect(() => lerDocumento('<nfse/>')).toThrow(/não é de NF-e nem de CT-e/));
});

describe('o que o documento é para os créditos', () => {
	const c = (o, entSai = 'E') => classificar(doc({ itens: UM, ...o }), { base: BASE, entSai });
	test('compra', () => expect(c({})).toEqual({ tipo: 'AQUISICAO', referencia: null, propria: false }));
	test('devolução de compra abate a nota citada; citando várias, não escolhe uma', () => {
		const propria = { emit: '11222333000144', dest: '99888777000166', fin: 4 };
		expect(c({ ...propria, ref: [CHAVE] }, 'S')).toMatchObject({ tipo: 'ESTORNO', referencia: CHAVE });
		expect(c({ ...propria, ref: [CHAVE, CHAVE.replace('123', '124')] }, 'S')).toMatchObject({ tipo: 'ESTORNO', referencia: null });
	});
	test('nota de crédito do fornecedor abate; perda em estoque (débito 07) também', () => {
		expect(c({ fin: 5, ref: [CHAVE] }).tipo).toBe('ESTORNO');
		expect(c({ emit: '11222333000144', fin: 6, debito: '07' }, 'S').tipo).toBe('ESTORNO');
	});
	test('notas de débito próprias: 01, 02, 05 e 07 tiram crédito; as demais mexem só no débito', () => {
		const propria = (debito, entSai = 'S') => c({ emit: '11222333000144', dest: '11222333000144', fin: 6, debito }, entSai).tipo;
		expect(['01', '02', '05', '07'].map((t) => propria(t))).toEqual(['ESTORNO', 'ESTORNO', 'ESTORNO', 'ESTORNO']);
		expect(propria('02', 'E')).toBe('ESTORNO');
		expect(['03', '04', '06', '08'].map((t) => propria(t, 'E'))).toEqual(['NAO_APLICA', 'NAO_APLICA', 'NAO_APLICA', 'NAO_APLICA']);
	});
	test('nota de crédito: 02 e 05 são crédito de quem emite; as demais do fornecedor abatem', () => {
		expect(c({ fin: 5, credito: '05' }).tipo).toBe('NAO_APLICA');
		expect(c({ fin: 5, credito: '04', ref: [CHAVE] }).tipo).toBe('ESTORNO');
		expect(c({ emit: '11222333000144', dest: '11222333000144', fin: 5, credito: '05' })).toMatchObject({ tipo: 'AQUISICAO', propria: true });
		expect(c({ emit: '11222333000144', dest: '55666777000188', fin: 5, credito: '04' }).tipo).toBe('NAO_APLICA');
	});
	test('devolução de venda, transferência e outras saídas ficam fora', () => {
		expect(c({ fin: 4 }).tipo).toBe('NAO_APLICA');
		expect(c({ emit: '11222333000225', dest: '11222333000144' }).tipo).toBe('NAO_APLICA');
		expect(c({ emit: '11222333000144', dest: '99888777000166' }, 'S').tipo).toBe('NAO_APLICA');
	});
	test('nota própria de importação é compra', () => expect(c({ emit: '11222333000144', dest: '' }).tipo).toBe('AQUISICAO'));
});

describe('itens', () => {
	test('casa pela posição e, quando a ordem muda, só os de valor único', () => {
		const x = [{ item: 1, valor: 10, desconto: 0 }, { item: 2, valor: 20, desconto: 2 }];
		expect([...casarItens(x, [{ produto: 7, total: 10 }, { produto: 8, total: 18 }])]).toEqual([[1, 7], [2, 8]]);
		expect([...casarItens(x, [{ produto: 8, total: 18 }, { produto: 7, total: 10 }])]).toEqual([[1, 7], [2, 8]]);
		expect(casarItens([{ item: 1, valor: 10, desconto: 0 }], [{ produto: 7, total: 10 }, { produto: 8, total: 10 }]).size).toBe(0);
	});
	const nota = { nota: 5, filial: 1, base: BASE, ent_sai: 'E', cli_for: 'F', cancelada: 'N', chave: CHAVE, modelo: '55', numero: 123, serie: '1', emissao: '2026-12-05', entrada: '2026-12-06', valor: 1500, pessoa_doc: '99.888.777/0001-66', pessoa: 'F' };
	test('item isento e de uso pessoal não dão crédito', () => {
		const xml = nfe({ itens: [item(1, '1000.00', '000', '9.00', '1.00'), item(2, '500.00', '000', '4.50', '0.50'), item(3, '50.00', '410', null)] });
		const r = montar(nota, { origem: 'NOTA_LANCADA', xml }, [{ produto: 1, total: 1000, pessoal: false }, { produto: 2, total: 500, pessoal: true }, { produto: 3, total: 50, pessoal: false }]);
		expect(r.documento).toMatchObject({ TIPO: 'AQUISICAO', DESTACADO_CBS: 13.5, SEM_DIREITO_CBS: 4.5, SEM_DIREITO_IBS: 0.5, ORIGEM_XML: 'NOTA_LANCADA' });
		expect(r.itens.map((i) => i.SEM_DIREITO)).toEqual([null, 'USO_CONSUMO_PESSOAL', 'OPERACAO_SEM_CREDITO']);
	});
	test('diferimento (CST 510/515): o valor do XML já vem sem a parte diferida e dá crédito', () => {
		const xml = nfe({ itens: [item(1, '1000.00', '510', '4.50', '0.50')] });
		const r = montar(nota, { origem: 'NOTA_LANCADA', xml }, [{ produto: 1, total: 1000, pessoal: false }]);
		expect(r.documento).toMatchObject({ DESTACADO_CBS: 4.5, SEM_DIREITO_CBS: 0 });
		expect(r.itens[0].SEM_DIREITO).toBe(null);
	});
	test('crédito presumido só conta na nota emitida pela própria empresa', () => {
		const itemPresumido = '<det nItem="1"><prod><xProd>Soja</xProd><vProd>1000.00</vProd></prod><imposto><IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib><gIBSCBS><vBC>0</vBC><gIBSUF><pIBSUF>0</pIBSUF><vIBSUF>0</vIBSUF></gIBSUF><gIBSMun><pIBSMun>0</pIBSMun><vIBSMun>0</vIBSMun></gIBSMun><vIBS>0</vIBS><gCBS><pCBS>0</pCBS><vCBS>0</vCBS></gCBS></gIBSCBS><gCredPresOper><vBCCredPres>1000</vBCCredPres><cCredPres>1</cCredPres><gCBSCredPres><pCredPres>0.9</pCredPres><vCredPres>9.00</vCredPres></gCBSCredPres></gCredPresOper></IBSCBS></imposto></det>';
		const propria = montar({ ...nota, pessoa_doc: '123.456.789-09' }, { origem: 'NOTA_LANCADA', xml: nfe({ itens: [itemPresumido], emit: '11222333000144', dest: '12345678909' }) });
		expect(propria.documento).toMatchObject({ TIPO: 'AQUISICAO', PRESUMIDO_CBS: 9, PRESUMIDO_IBS: 0 });
		expect(montar(nota, { origem: 'NOTA_LANCADA', xml: nfe({ itens: [itemPresumido] }) }).documento).toMatchObject({ TIPO: 'AQUISICAO', PRESUMIDO_CBS: 0 });
	});
	test('sem XML, ou com o XML de outra nota, nada é estimado', () => {
		expect(montar(nota, null).documento).toMatchObject({ ORIGEM_XML: 'SEM_XML', DESTACADO_CBS: 0, TIPO: 'AQUISICAO', TENTADO: 0 });
		const outro = nfe({ itens: UM, chave: CHAVE.replace('000000123', '000000999') });
		expect(montar(nota, { origem: 'NOTA_LANCADA', xml: outro }).documento).toMatchObject({ ORIGEM_XML: 'SEM_XML', DESTACADO_CBS: 0, TENTADO: 1 });
	});
});

describe('arquivo da CBS', () => {
	const arquivo = (extra = {}) => JSON.stringify({ ni: BASE, geradoEm: '2026-12-17T02:00:00Z', apuracao: [{ pa: '12/2026', creditos: [{ origem: 0, documento: 55, chave: CHAVE, emissao: '2026-12-05T10:00:00-03:00', atualizacao: '2026-12-16T12:00:00-03:00',
		cbs: { apurado: 9, apropriacao: { aApropriar: 4, apropriado: 5, utilizacao: { utilizado: 2, naoUtilizado: { saldoCredor: 3 } } } } }] }], ...extra });
	test('lê os valores, as datas em Brasília e os dados da chave', () => {
		const r = arquivos.lerCbs(arquivo(), BASE);
		expect(r.geradoEm).toBe('2026-12-16 23:00:00');
		expect(r.registros[0]).toMatchObject({ chave: CHAVE, periodo: '2026-12-01', apurado: 9, aApropriar: 4, apropriado: 5, utilizado: 2, saldo: 3, prescrito: 0, emitenteDoc: '99888777000166', numero: '123', lancamento: 0 });
	});
	test('lista vazia é válida; outro CNPJ e JSON quebrado não', () => {
		expect(arquivos.lerCbs(arquivo({ apuracao: [] }), BASE).registros).toEqual([]);
		expect(() => arquivos.lerCbs(arquivo(), '99999999')).toThrow(/outro CNPJ/);
		expect(() => arquivos.lerCbs('{', BASE)).toThrow(/JSON válido/);
	});
});

describe('arquivo do IBS', () => {
	const operacao = (adquirente, lista) => ({ ID: 1, CHAVE_ACESSO: CHAVE, DTH_EMISSAO: '2026-12-05 13:00:00.000 +00:00', CNPJ_FORNECEDOR: '99888777', CNPJ_ADQUIRENTE: adquirente, extrato_cc: { hash: 'x', lista } });
	const linhas = [
		{ ID: 10, DTH_LANCTO: '2026-12-05 13:00:00.000 +00:00', MOV: 'Emissão', CREDITO_A_PROPRIAR: 1, DEBITO_EM_ABERTO: 1 },
		{ ID: 11, DTH_LANCTO: '2026-12-10 13:00:00.000 +00:00', MOV: 'Pagamento', CREDITO_A_PROPRIAR: -1, CREDITO_NAO_UTILIZADO: 1 },
		{ ID: 12, DTH_LANCTO: '2026-12-10 13:00:00.000 +00:00', MOV: 'Só débito', DEBITO_EXTINTO: 1 },
	];
	const header = { datageracao: '2026-12-17 08:00:00', parametrosgeracao: { datainicial: '2026-12-01 00:00:00', datafinal: '2026-12-16 23:59:59' } };
	const texto = JSON.stringify({ header: { ...header, operacoes: [operacao(BASE, linhas), operacao('99999999', linhas)] } });
	test('a soma das linhas dá a posição; operação de outro adquirente é ignorada', () => {
		const r = arquivos.lerIbs(texto, BASE);
		expect(r).toMatchObject({ ignoradas: 1, de: '2026-12-01 00:00:00', ate: '2026-12-16 23:59:59' });
		expect(r.registros.map((x) => x.lancamento)).toEqual(['10', '11']);
		const soma = (c) => r.registros.reduce((s, x) => s + x[c], 0);
		expect([soma('apurado'), soma('apropriado'), soma('aApropriar'), soma('saldo')]).toEqual([1, 1, 0, 1]);
	});
	function zip(nome, conteudo, { senha = false } = {}) {
		const n = Buffer.from(nome); const dados = zlib.deflateRawSync(Buffer.from(conteudo));
		const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(dados.length, 18); local.writeUInt16LE(n.length, 26);
		const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(senha ? 1 : 0, 8); central.writeUInt16LE(8, 10); central.writeUInt32LE(dados.length, 20); central.writeUInt16LE(n.length, 28);
		const fim = Buffer.alloc(22); fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(1, 10); fim.writeUInt32LE(30 + n.length + dados.length, 16);
		return Buffer.concat([local, n, dados, central, n, fim]);
	}
	test('.zip do portal; com senha, sem .json ou cortado, explica', () => {
		expect(arquivos.abrir(zip('extrato.json', texto), 'a.zip')).toEqual([{ nome: 'extrato.json', conteudo: texto }]);
		expect(() => arquivos.abrir(zip('extrato.json', texto, { senha: true }), 'a.zip')).toThrow(/senha/);
		expect(() => arquivos.abrir(zip('leia.txt', 'x'), 'a.zip')).toThrow(/nenhum arquivo/);
		expect(() => arquivos.abrir(zip('extrato.json', texto).subarray(0, 60), 'a.zip')).toThrow(/incompleto/);
	});
});

describe('período coberto pela busca', () => {
	test.each([
		['primeira: desde o dia 1º do mês', '2026-12-17', null, { de: '2026-12-01', ate: '2026-12-16' }],
		['diária: desde a anterior', '2026-12-17', '2026-12-16', { de: '2026-12-16', ate: '2026-12-16' }],
		['depois de 20 dias: só os últimos 8', '2026-12-17', '2026-11-27', { de: '2026-12-09', ate: '2026-12-16' }],
		['mais de 3 meses sem busca: volta ao dia 1º', '2026-12-17', '2026-07-01', { de: '2026-12-01', ate: '2026-12-16' }],
		['no dia 1º ainda não cobre nada', '2026-12-01', null, { de: null, ate: null }],
	])('%s', (_, gerado, anterior, esperado) => expect(receita.cobertura(gerado, anterior)).toEqual(esperado));
});

describe('cliente da Receita (simulador)', () => {
	let servidor; let env;
	const credencial = (extra = {}) => ({ id: 'demo-1', segredo: 'segredo-demo', ambiente: 'PRODUCAO_RESTRITA', chave: Math.random().toString(), ...extra });
	beforeAll((pronto) => { servidor = simulada.criar({ dados: { [BASE]: [{ pa: '12/2026', creditos: [] }] }, segundos: 0, limite: 2 }); servidor.listen(0, '127.0.0.1', () => { env = { CBS_URL_API: `http://127.0.0.1:${servidor.address().port}` }; pronto(); }); });
	afterAll((pronto) => { servidor.close(() => pronto()); });
	test('solicita, confere e baixa; no limite do dia, 429 vira mensagem clara', async () => {
		const c = credencial();
		const { tiquete } = await cliente.solicitarCreditos(c, BASE, { env });
		expect(await cliente.situacao(c, tiquete, { env })).toMatchObject({ situacao: 'CONCLUIDA' });
		expect(JSON.parse(await cliente.baixar(c, tiquete, { env }))).toMatchObject({ ni: BASE });
		await cliente.solicitarCreditos(c, BASE, { env });
		await expect(cliente.solicitarCreditos(c, BASE, { env })).rejects.toThrow(/limite de solicitações do dia/);
	});
	test('credencial errada não mostra o segredo', async () => {
		const erro = await cliente.token(credencial({ segredo: 'segredo-errado' }), { env }).catch((e) => e);
		expect(erro).toMatchObject({ status: 422 });
		expect(erro.message).not.toMatch(/segredo-errado|demo-1/);
	});
	test('sem CBS_LIBERADO nada sai da máquina', async () => {
		const buscar = jest.fn();
		await expect(cliente.token(credencial(), { env: {}, buscar })).rejects.toThrow(/desligada/);
		expect(buscar).not.toHaveBeenCalled();
	});
});

test('o crédito presumido entra no esperado só com a coluna no banco', () => {
	expect(catalogo.expressoes('CBS', { presumido: true }).esperado).toMatch(/D\.DESTACADO_CBS \+ IFNULL\(D\.PRESUMIDO_CBS, 0\)/);
	expect(catalogo.expressoes('IBS', { presumido: true }).presumido).toBe('IFNULL(D.PRESUMIDO_IBS, 0)');
	expect(catalogo.expressoes('CBS', {}).presumido).toBe('0');
});

test('colunas, ordenações e filtros prontos usam chaves do catálogo', () => {
	for (const t of ['CBS', 'IBS']) {
		const campos = catalogo.campos(t);
		const ordens = catalogo.ordenacoes(t);
		Object.entries(catalogo.colunas(t)).forEach(([k, c]) => { expect(Boolean(c.dado) !== Boolean(c.sql)).toBe(true); if (c.ordem) expect(ordens[c.ordem]).toBeTruthy(); expect(k).toMatch(/^[a-z_]+$/); });
		catalogo.ATALHOS.forEach((a) => a.definicao.itens.forEach((i) => expect(campos[i.campo]).toBeTruthy()));
	}
});
