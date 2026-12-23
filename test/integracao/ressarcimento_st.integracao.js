/*
 * Integração do ressarcimento de ICMS ST (services/contabil/ressarcimento_st) com MySQL de verdade: consultas ao espelho e
 * às notas, XML, saldo do desktop, gravação, fechamento e reabertura. Empresa 1 no RS, 2 no PR; dados fictícios.
 * Rodar só este arquivo: INTEGRACAO_PREFIXO=itressarc npm run test:integracao -- test/integracao/ressarcimento_st
 */
const fs = require('fs');
const path = require('path');
const { conectar, config, T } = require('./banco/conexao');
const servico = require('../../services/contabil/ressarcimento_st');
const consulta = require('../../services/contabil/ressarcimento_st/consulta');
const adrc = require('../../services/contabil/ressarcimento_st/adrc');
const { mediasDoEstoque } = require('../../services/contabil/ressarcimento_st/estoque');
const { validar } = require('../../services/contabil/ressarcimento_st/adrc_validar');
const { digitoChave } = require('../../services/contabil/espelho_fiscal_auditoria');
const sped = require('../../services/sped_fiscal/ressarcimentoSt');
const { Referencias } = require('../../services/sped_fiscal/referencias');
const { lerParametros } = require('../../services/sped_fiscal/motor');

const P = (t) => T('principal', t);
const SPED = `\`${config().prefixo}_sped_efd\``;
const SUP = { supervisor: 'S', userId: 1, headers: {}, ip: '127.0.0.1' };
const RAFAEL = () => ({ supervisor: 'N', userId: 3, headers: {}, ip: '127.0.0.1' }); // só a empresa 1
let con;
let numero = 0;

const inserir = async (tabela, linha) => (await con.query(`INSERT INTO ${tabela} SET ?`, [linha]))[0].insertId;
const ler = async (sql, v) => (await con.query(sql, v))[0];

/** Nota com itens [{ item, produto, cfop, cst, quantidade, total, base_icms, icms, base_st, st, fcp }]. espelho = false: só no faturamento. */
async function nota({ filial = 1, data, saida_em = data, referencia, ent = 'S', tipo = 'V', itens, espelho = true, cancelada = 'N', situacao = 'A', modelo = '55', xml, cabecalho = () => ({}) }) {
	const transacao = { S: { V: 1, D: 4 }, E: { C: 2, D: 3 } }[ent][tipo];
	const cab = { FILIAL: filial, NUMERO_NF: ++numero, SERIE: filial * 10 + (modelo === '55' ? 1 : 2), TRANSACAO: transacao + filial * 100, DATA_EMISSAO: data, DATA_SAIDA_ENTRADA: saida_em, NF_DEVOLVIDA: referencia || 0, CANCELADA: cancelada, SITUACAO_NFE: situacao, CLI_FOR: ent === 'S' ? 'C' : 'F' };
	Object.assign(cab, cabecalho(numero, data));
	const id = await inserir(P('cad_nf'), cab);
	if (espelho) await inserir(P('cad_nf_espelho'), { ...cab, CODIGO: id });
	const ids = [];
	for (const [i, x] of itens.entries()) {
		const m = { CHAVE_MVTO: id, ITEM: i + 1, TIPO: 'F', ENT_SAI: ent, PRODUTO: x.produto, CFOP: x.cfop || '', CST: x.cst || '060', QUANTIDADE: x.quantidade, TOTAL: x.total || 0, DATA_MVTO: data };
		const t = { CHAVE_MVTO: id, ITEM: i + 1, PROD_SERV: 'P', ENT_SAI: ent, PRODUTO: x.produto, BASE_ICMS: x.base_icms || 0, VALOR_ICMS: x.icms || 0, BASE_SUBST: x.base_st || 0, VALOR_SUBST: x.st || 0, VALOR_FCPST: x.fcp || 0 };
		const mv = await inserir(P('mvto_produtos'), m);
		// Movimento de estoque do mesmo item: não pode ser contado de novo
		await inserir(P('mvto_produtos'), { ...m, TIPO: 'T' });
		const tr = await inserir(P('mvto_tributos'), t);
		if (espelho) {
			await inserir(P('mvto_produtos_espelho'), { ...m, CODIGO: mv });
			await inserir(P('mvto_tributos_espelho'), { ...t, CODIGO: tr });
		}
		ids.push(mv);
	}
	if (xml) await inserir(P('xml_fatur'), { FATUR: id, XML_NFE: xml });
	return { id, numero, itens: ids };
}
const xmlRetido = (itens) => `<nfeProc><NFe><infNFe>${itens.map((x, i) => `<det nItem="${i + 1}"><prod><vProd>${x.total.toFixed(2)}</vProd></prod><imposto><ICMS><ICMS60><orig>0</orig><CST>60</CST><vBCSTRet>${x.base.toFixed(2)}</vBCSTRet><pST>18.00</pST></ICMS60></ICMS></imposto></det>`).join('')}</infNFe></NFe></nfeProc>`;
const retida = (produto, data, quantidade, extra = {}) => nota({ data, ent: 'E', tipo: 'C', itens: [{ produto, quantidade, total: quantidade * 170 }], xml: xmlRetido([{ total: quantidade * 170, base: quantidade * 200 }]), ...extra });
const venda = (produto, data, quantidade, extra = {}) => nota({ data, itens: [{ produto, quantidade, cfop: '6.102', cst: '000', ...(extra.item || {}) }], ...extra, item: undefined });
const apuracao = async (id) => (await ler(`SELECT * FROM ${P('ressarcimento_st_apuracao')} WHERE ID = ?`, [id]))[0];
const entradaDe = async (mvto) => (await ler(`SELECT * FROM ${P('ressarcimento_st_entrada')} WHERE ID_MVTO = ?`, [mvto]))[0];
const doProduto = (r, produto) => r.itens.filter((i) => i.produto === produto);

beforeAll(async () => {
	con = await conectar();
	for (const arquivo of ['script_ressarcimento_st.sql', 'script_ressarcimento_st_sped.sql', 'script_adrc_st.sql', 'script_adrc_st.sql']) {
		await con.query(fs.readFileSync(path.join(__dirname, '../../scripts_banco', arquivo), 'utf8').split('${DB_PREFIX}').join(config().prefixo));
	}
	// Reexecução com os bancos mantidos
	await con.query('SET FOREIGN_KEY_CHECKS = 0');
	for (const t of ['ressarcimento_st_arquivo', 'ressarcimento_st_consumo', 'ressarcimento_st_item', 'ressarcimento_st_apuracao', 'fatur_refer', 'ressarcimento_st_entrada', 'cad_nf', 'cad_nf_espelho', 'mvto_produtos', 'mvto_produtos_espelho', 'mvto_tributos', 'mvto_tributos_espelho', 'xml_fatur', 'sped_geracao', 'series', 'transacoes']) await con.query(`TRUNCATE ${P(t)}`);
	await con.query(`DELETE FROM ${P('empresas')} WHERE FILIAL = 2`);
	await con.query(`UPDATE ${P('empresas')} SET ESTADO = 'RS' WHERE FILIAL = 1`);
	await inserir(P('empresas'), { FILIAL: 2, NOME_REDUZ: 'Empresa PR', NOME_FANTASIA: 'Empresa PR Teste', CNPJ: '00.000.000/0002-72', ATIVO: 'S', ESTADO: 'PR' });
	await con.query(`CREATE DATABASE IF NOT EXISTS ${SPED} DEFAULT CHARACTER SET latin1; DROP TABLE IF EXISTS ${SPED}.recuperacao_st;
		CREATE TABLE ${SPED}.recuperacao_st (ID INT AUTO_INCREMENT PRIMARY KEY, CHAVE_MVTO_ULT INT NOT NULL DEFAULT 0, ITEM INT NOT NULL DEFAULT 0, PRODUTO INT NOT NULL DEFAULT 0, QTDE_UTILIZADA DECIMAL(11,7) NOT NULL DEFAULT 0,
			GERADO_POR ENUM('NOTA','SPED','GUIA') NOT NULL DEFAULT 'SPED', VALOR_ICMS_ST DECIMAL(15,2) NOT NULL DEFAULT 0, ALIQ_ST_ULT_E DECIMAL(5,2) NOT NULL DEFAULT 0)`);
	for (const f of [1, 2]) {
		await inserir(P('series'), { CODIGO: f * 10 + 1, FILIAL: f, NOME: '1', MODELO: '55', MOD_SINTEGRA: '55', GERAR: 'S', ORIGEM: 'P' });
		await inserir(P('series'), { CODIGO: f * 10 + 2, FILIAL: f, NOME: '2', MODELO: '65', MOD_SINTEGRA: '65', GERAR: 'S', ORIGEM: 'P' });
		for (const [c, ENT_SAI, TIPO] of [[1, 'S', 'V'], [2, 'E', 'C'], [3, 'E', 'D'], [4, 'S', 'D']]) await inserir(P('transacoes'), { CODIGO: c + f * 100, FILIAL: f, NOME: `T${c}`, ENT_SAI, TIPO });
	}
});
afterAll(async () => {
	await con.query(`DROP DATABASE IF EXISTS ${SPED}`);
	await con.end();
});

test('RS: XML, saldo do desktop, notas inválidas fora, saldo entre meses, fechar e reabrir', async () => {
	const antiga = await retida(100, '2025-11-03', 100, { espelho: false }); // só no faturamento
	const nova = await retida(100, '2026-01-02', 20);
	// Linhas repetidas do desktop: 8 já usadas, não 16
	for (let i = 0; i < 2; i++) await inserir(`${SPED}.recuperacao_st`, { CHAVE_MVTO_ULT: nova.id, ITEM: 1, PRODUTO: 100, QTDE_UTILIZADA: 8 });
	await retida(100, '2026-01-03', 500, { cancelada: 'S' });
	await retida(100, '2026-02-15', 500); // depois do mês
	await venda(100, '2026-01-13', 50);
	await venda(100, '2026-01-14', 10, { cancelada: 'S' });
	await venda(100, '2026-01-14', 10, { situacao: 'N' }); // não transmitida
	await venda(100, '2026-01-14', 10, { modelo: '65' }); // NFC-e
	await venda(100, '2026-01-14', 10, { item: { cfop: '5.405' } });
	await nota({ data: '2026-01-15', tipo: 'D', itens: [{ produto: 100, quantidade: 5, cfop: '6.411' }] });
	const devolucao = await nota({ data: '2026-01-20', ent: 'E', tipo: 'D', itens: [{ produto: 100, quantidade: 1, cfop: '2.411' }] });
	await venda(999, '2026-01-20', 3); // nunca comprado com ST

	const r = await servico.apurar(SUP, { filial: 1, ano: 2026, mes: 1 });
	expect(r.itens).toHaveLength(1);
	expect(r).toMatchObject({ METODO: 'ULTIMAS_ENTRADAS', VALOR_ICMS: 1530, VALOR_ST: 270, VALOR_TOTAL: 1800, ITENS: 1, PENDENTES: 0 });
	expect(r.avisos.join(' ')).toContain(String(devolucao.numero));
	const consumo = await ler(`SELECT E.ID_MVTO mvto, C.QUANTIDADE q, C.VALOR_ICMS i, C.VALOR_ST s FROM ${P('ressarcimento_st_consumo')} C JOIN ${P('ressarcimento_st_entrada')} E ON E.ID = C.ID_ENTRADA ORDER BY E.DATA_ENTRADA DESC`);
	expect(consumo.map((c) => [c.mvto, Number(c.q), Number(c.i), Number(c.s)])).toEqual([[nova.itens[0], 12, 367.2, 64.8], [antiga.itens[0], 38, 1162.8, 205.2]]);
	const e = await entradaDe(nova.itens[0]);
	expect(e).toMatchObject({ ORIGEM: 'XML', RESPONSAVEL: 'REMETENTE_INDIRETO', DATA_ENTRADA: '2026-01-02', ID_NOTA: nova.id });
	expect(Number(e.USADA_DESKTOP)).toBe(8);

	// Apurar de novo dá o mesmo resultado, sem duplicar
	const de_novo = await servico.apurar(SUP, { filial: 1, ano: 2026, mes: 1 });
	expect([de_novo.id, de_novo.VALOR_TOTAL]).toEqual([r.id, 1800]);
	expect((await ler(`SELECT COUNT(*) n FROM ${P('ressarcimento_st_consumo')}`))[0].n).toBe(2);

	// Fevereiro usa o que sobrou: a entrada de fevereiro é posterior à saída do dia 10
	await venda(100, '2026-02-10', 62);
	const fev = await servico.apurar(SUP, { filial: 1, ano: 2026, mes: 2 });
	expect(fev).toMatchObject({ VALOR_TOTAL: 2232, PENDENTES: 0 }); // 62 = 100 - 38, tudo da antiga
	await venda(100, '2026-01-30', 1);
	const jan = await servico.apurar(SUP, { filial: 1, ano: 2026, mes: 1 });
	expect(jan.VALOR_TOTAL).toBe(1836);
	expect((await apuracao(fev.id)).DESATUALIZADA).toBe('S');
	await expect(servico.fechar(SUP, fev.id)).rejects.toMatchObject({ tipo: 'em_uso' });
	const fev2 = await servico.apurar(SUP, { filial: 1, ano: 2026, mes: 2 });
	expect(fev2).toMatchObject({ PENDENTES: 1, VALOR_TOTAL: 0 });
	expect(doProduto(fev2, 100)[0].situacao).toBe('SALDO_INSUFICIENTE');
	await expect(servico.fechar(SUP, fev2.id)).rejects.toThrow('pendência');
	await retida(100, '2026-02-05', 10);
	expect(await servico.apurar(SUP, { filial: 1, ano: 2026, mes: 2 })).toMatchObject({ PENDENTES: 0, VALOR_TOTAL: 2232 });

	// Fechamento em ordem, trava e reabertura
	await expect(servico.fechar(SUP, fev.id)).rejects.toThrow('Feche antes o mês 01/2026');
	await servico.fechar(SUP, jan.id, { protocolo: 'P-1' });
	expect(await apuracao(jan.id)).toMatchObject({ SITUACAO: 'FECHADA', PROTOCOLO: 'P-1', ID_USUARIO_FECHAMENTO: 1 });
	await servico.fechar(SUP, fev.id);
	await expect(servico.apurar(SUP, { filial: 1, ano: 2026, mes: 1 })).rejects.toMatchObject({ tipo: 'em_uso' });
	await expect(servico.apurar(SUP, { filial: 1, ano: 2025, mes: 12 })).rejects.toThrow('01/2026 já está fechado');
	await expect(servico.reabrir(SUP, jan.id)).rejects.toThrow('02/2026 já está fechado');
	const sped = await inserir(P('sped_geracao'), { FILIAL: 1, ANO: 2026, MES: 2, SITUACAO: 'T' });
	await expect(servico.reabrir(SUP, fev.id)).rejects.toThrow('já foi transmitido');
	await con.query(`DELETE FROM ${P('sped_geracao')} WHERE ID = ?`, [sped]);
	await servico.reabrir(SUP, fev.id);
	expect(await apuracao(fev.id)).toMatchObject({ SITUACAO: 'ABERTA', DATA_FECHAMENTO: null });
	const log = await ler(`SELECT * FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'ressarcimento_st_apuracao' AND REGISTRO_ID = ?`, [jan.id]);
	expect(log.length).toBeGreaterThan(1);
});

test('compra sem XML: item pendente, valor informado, e a compra usada em mês fechado não muda', async () => {
	const compra = await nota({ data: '2026-05-04', ent: 'E', tipo: 'C', itens: [{ produto: 200, quantidade: 10, total: 1700 }] });
	await venda(200, '2026-05-10', 5);
	const r = await servico.apurar(SUP, { filial: 1, ano: 2026, mes: 5 });
	expect(r).toMatchObject({ PENDENTES: 1, VALOR_TOTAL: 0 });
	const e = await entradaDe(compra.itens[0]);
	expect(e.ORIGEM).toBe('PENDENTE');
	await expect(servico.informar(RAFAEL(), e.ID, { base_st: 0, aliquota_st: 18 })).rejects.toMatchObject({ tipo: 'invalido' });
	await expect(servico.informar(SUP, e.ID, { base_st: 2000, aliquota_st: 0 })).rejects.toMatchObject({ tipo: 'invalido' });
	await servico.informar(RAFAEL(), e.ID, { base_st: 2000, aliquota_st: 18 });
	expect((await apuracao(r.id)).DESATUALIZADA).toBe('S');
	const r2 = await servico.apurar(SUP, { filial: 1, ano: 2026, mes: 5 });
	expect(r2).toMatchObject({ PENDENTES: 0, VALOR_ICMS: 153, VALOR_ST: 27 });
	expect((await entradaDe(compra.itens[0]))).toMatchObject({ ORIGEM: 'INFORMADA', ID_USUARIO: 3 }); // a apuração não desfaz
	for (const mes of [2]) await servico.fechar(SUP, (await ler(`SELECT ID FROM ${P('ressarcimento_st_apuracao')} WHERE FILIAL = 1 AND ANO = 2026 AND MES = ?`, [mes]))[0].ID);
	await servico.fechar(SUP, r.id);
	await expect(servico.informar(SUP, e.ID, { base_st: 3000, aliquota_st: 18 })).rejects.toMatchObject({ tipo: 'em_uso' });
});

test('PR: média ponderada com o mês anterior, exportação só avisa e empresa não liberada responde 404', async () => {
	const st = (quantidade, icms, valor) => ({ produto: 300, quantidade, cst: '010', total: icms * 8, base_icms: icms * 8, icms, base_st: ((icms + valor) * 100) / 18, st: valor });
	const c = { filial: 2, ent: 'E', tipo: 'C' };
	await nota({ ...c, data: '2025-12-10', itens: [st(10, 100, 50)] });
	await nota({ ...c, data: '2026-01-05', itens: [st(10, 200, 100)] });
	await nota({ ...c, data: '2026-01-20', itens: [st(30, 900, 300)] });
	await venda(300, '2026-01-10', 4, { filial: 2, item: { icms: 12 } });
	await venda(300, '2026-01-11', 2, { filial: 2, item: { cfop: '7.102' } });
	const r = await servico.apurar(SUP, { filial: 2, ano: 2026, mes: 1 });
	expect(r).toMatchObject({ METODO: 'MEDIA_PONDERADA', VALOR_ICMS: 110, VALOR_ST: 40, PENDENTES: 0 });
	expect(r.avisos.join(' ')).toContain('1 item(ns) de exportação');
	await venda(300, '2026-01-12', 35, { filial: 2, item: { cfop: '5.405' } }); // venda interna não é declarada: não busca dezembro
	expect(await servico.apurar(SUP, { filial: 2, ano: 2026, mes: 1 })).toMatchObject({ VALOR_ICMS: 110, VALOR_ST: 40 });
	await venda(300, '2026-01-13', 37, { filial: 2, item: { icms: 50 } }); // 41 declaradas > 40 compradas no mês
	expect(await servico.apurar(SUP, { filial: 2, ano: 2026, mes: 1 })).toMatchObject({ VALOR_ICMS: 984, VALOR_ST: 369 });
	await expect(servico.apurar(RAFAEL(), { filial: 2, ano: 2026, mes: 1 })).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	await expect(servico.fechar(RAFAEL(), r.id)).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	await expect(servico.apurar(SUP, { filial: 2, ano: 2026, mes: 13 })).rejects.toMatchObject({ tipo: 'invalido' });
});

test('PR: emissão, venda sem ICMS, devoluções, dados do XML e alíquota sobre o valor da compra', async () => {
	const base = { filial: 2 };
	const c = { ...base, ent: 'E', tipo: 'C' };
	const comXml = await nota({ ...c, data: '2026-03-02', itens: [{ produto: 600, quantidade: 10, total: 1700 }], xml: xmlRetido([{ total: 1700, base: 2000 }]) });
	const semXml = await nota({ ...c, data: '2026-03-03', itens: [{ produto: 600, quantidade: 10, total: 1000 }] });
	await nota({ ...base, data: '2026-03-20', tipo: 'D', referencia: comXml.id, itens: [{ produto: 600, quantidade: 2, cfop: '6.411' }] });
	const fimDoMes = await venda(600, '2026-03-31', 6, { ...base, saida_em: '2026-04-01', item: { icms: 80 } }); // vale a emissão
	const semIcms = await venda(600, '2026-03-15', 3, base);
	const devolvida = await nota({ ...base, data: '2026-03-31', ent: 'E', tipo: 'D', itens: [{ produto: 600, quantidade: 1, cfop: '2.411' }] });
	await inserir(P('fatur_refer'), { REFERENCIADOR: devolvida.id, REFERENCIADO: fimDoMes.id });
	const solta = await nota({ ...base, data: '2026-03-31', ent: 'E', tipo: 'D', itens: [{ produto: 600, quantidade: 1, cfop: '2.411' }] });

	const r = await servico.apurar(SUP, { filial: 2, ano: 2026, mes: 3 });
	expect(r).toMatchObject({ PENDENTES: 1, ITENS: 0 });
	expect(r.itens.map((i) => i.situacao).sort()).toEqual(['ENTRADA_SEM_VALOR', 'SEM_ICMS_DESTACADO']);
	expect(r.avisos.join(' ')).toContain(`sem ICMS destacado ficaram sem recuperação (notas ${semIcms.numero})`);
	expect(r.avisos.join(' ')).toContain(`sem a nota de origem não foram abatidas (notas ${solta.numero})`);
	expect(await entradaDe(comXml.itens[0])).toMatchObject({ NUMERO_ITEM_XML: 1, CST_NOTA: '60', ORIGEM: 'XML' });
	expect(Number((await entradaDe(comXml.itens[0])).QUANTIDADE_DEVOLVIDA)).toBe(2);
	const pendente = await entradaDe(semXml.itens[0]);
	expect((await consulta.compras(SUP, r.id, { situacao: 'PENDENTE' })).data[0]).toMatchObject({ codigo: pendente.ID, informavel: true, aceita_valor_compra: true });
	await servico.informar(SUP, pendente.ID, { usar_valor_compra: true, aliquota_st: 19.5 });
	expect(await entradaDe(semXml.itens[0])).toMatchObject({ ORIGEM: 'VALOR_COMPRA', NUMERO_ITEM_XML: null });

	// Compras: 8 líquidas (360 - 72 = 288) + 10 (195) = 483 / 18 = 26,83; vendas líquidas: 5
	const pronto = await servico.apurar(SUP, { filial: 2, ano: 2026, mes: 3 });
	expect(pronto).toMatchObject({ PENDENTES: 0, ITENS: 1, VALOR_TOTAL: 134.15 });
	expect((await entradaDe(semXml.itens[0])).ORIGEM).toBe('VALOR_COMPRA'); // a apuração não desfaz
	const [item] = (await consulta.itens(SUP, pronto.id, { situacao: 'CALCULADO' })).data;
	expect(item).toMatchObject({ quantidade: 6, quantidade_devolvida: 1, icms_destacado: 80, valor_total: 134.15 });
	expect((await consulta.avisos(SUP, pronto.id)).avisos).toEqual(pronto.avisos);
	// Abril: a nota emitida em março não se repete, e a devolução dela só avisa
	await nota({ ...c, data: '2026-04-02', itens: [{ produto: 600, quantidade: 10, total: 1700 }], xml: xmlRetido([{ total: 1700, base: 2000 }]) });
	await venda(600, '2026-04-10', 1, { ...base, item: { icms: 20 } });
	const tardia = await nota({ ...base, data: '2026-04-15', ent: 'E', tipo: 'D', referencia: fimDoMes.id, itens: [{ produto: 600, quantidade: 1, cfop: '2.411' }] });
	const abril = await servico.apurar(SUP, { filial: 2, ano: 2026, mes: 4 });
	expect(abril).toMatchObject({ VALOR_TOTAL: 36, ITENS: 1 });
	expect(abril.avisos.join(' ')).toContain(`já recuperadas em mês anterior (notas ${tardia.numero})`);
	const doRs = (await ler(`SELECT ID FROM ${P('ressarcimento_st_entrada')} WHERE PRODUTO = 200 LIMIT 1`))[0];
	await expect(servico.informar(SUP, doRs.ID, { usar_valor_compra: true, aliquota_st: 18 })).rejects.toMatchObject({ tipo: expect.stringMatching(/invalido|em_uso/) });
});

test('RS optante do art. 25-B e UF sem regra são recusados', async () => {
	await con.query(`REPLACE INTO ${P('empresa_parametros')} (empresa_id, ressarcimento_st_ajuste_rs) VALUES (1, 'S')`);
	await expect(servico.apurar(SUP, { filial: 1, ano: 2026, mes: 6 })).rejects.toThrow('25-B');
	await con.query(`UPDATE ${P('empresa_parametros')} SET ressarcimento_st_ajuste_rs = 'N' WHERE empresa_id = 1`);
	await con.query(`UPDATE ${P('empresas')} SET ESTADO = 'SP' WHERE FILIAL = 1`);
	await expect(servico.apurar(SUP, { filial: 1, ano: 2026, mes: 6 })).rejects.toThrow('não atende empresas de SP');
	await con.query(`UPDATE ${P('empresas')} SET ESTADO = 'RS' WHERE FILIAL = 1`);
});

test('consulta: situações, filtros, compra pendente ligada ao item e só os meses dela marcados', async () => {
	await inserir(T('publico', 'cad_prod'), { CODIGO: 400, DESCRICAO: 'Produto fictício 400' }).catch(() => {});
	const compra = await nota({ data: '2026-07-02', ent: 'E', tipo: 'C', itens: [{ produto: 400, quantidade: 10, total: 1000 }] });
	const saida = await venda(400, '2026-07-10', 4);
	const jul = await servico.apurar(SUP, { filial: 1, ano: 2026, mes: 7 });
	await retida(401, '2026-08-01', 10);
	await venda(401, '2026-08-05', 2);
	const ago = await servico.apurar(SUP, { filial: 1, ano: 2026, mes: 8 });
	expect([jul.PENDENTES, ago.PENDENTES]).toEqual([1, 0]);

	const pendentes = await consulta.listar(SUP, { filial: 1, situacao: 'PENDENTE' });
	expect(pendentes.data.map((a) => a.codigo)).toEqual([jul.id]);
	expect((await consulta.listar(SUP, { filial: 1, situacao: 'PRONTA', mes_inicial: '2026-08', mes_final: '2026-08' })).data.map((a) => a.codigo)).toEqual([ago.id]);
	expect(await consulta.listar(SUP, { texto: String(saida.numero), somente_total: '1' })).toEqual({ total: 1 });
	expect((await consulta.listar(RAFAEL(), {})).data.every((a) => a.filial === 1)).toBe(true);
	const todas = await consulta.listar(SUP, { limit: 0 });
	expect(new Set(todas.data.map((a) => a.filial))).toEqual(new Set([1, 2]));
	expect(todas.data).toHaveLength(todas.total);
	await expect(consulta.ler(RAFAEL(), todas.data.find((a) => a.filial === 2).codigo)).rejects.toMatchObject({ tipo: 'nao_encontrado' });

	// A compra sem valor aparece com quantidade 0 no item e como informável
	const { data: [item], total } = await consulta.itens(SUP, jul.id, { situacao: 'PENDENTE' });
	expect(total).toBe(1);
	expect(item).toMatchObject({ situacao: 'ENTRADA_SEM_VALOR', quantidade: 4, valor_total: 0 });
	expect(item.compras).toEqual([expect.objectContaining({ numero_nf: compra.numero, quantidade: 0, origem: 'PENDENTE' })]);
	const { data: [aInformar] } = await consulta.compras(SUP, jul.id, { situacao: 'PENDENTE' });
	expect(aInformar).toMatchObject({ informavel: true, so_aliquota: false, usada: 0, itens: 1, total: 1000 });
	expect((await consulta.ler(SUP, jul.id)).compras_pendentes).toBe(1);

	await servico.informar(SUP, aInformar.codigo, { base_st: 1200, aliquota_st: 18 });
	expect([(await apuracao(jul.id)).DESATUALIZADA, (await apuracao(ago.id)).DESATUALIZADA]).toEqual(['S', 'N']);
	expect((await consulta.ler(SUP, jul.id)).situacao).toBe('DESATUALIZADA');
	const refeita = await servico.apurar(SUP, { filial: 1, ano: 2026, mes: 7 });
	expect(refeita.PENDENTES).toBe(0);
	const feito = (await consulta.itens(SUP, refeita.id)).data[0];
	expect(feito.compras[0]).toMatchObject({ quantidade: 4, origem: 'INFORMADA' });
	expect(feito.valor_total).toBe(refeita.VALOR_TOTAL);
});

test('RS: a nota de CFOP 1.603 é comparada com o total; PR não tem a conferência', async () => {
	const [{ ID, VALOR_TOTAL }] = await ler(`SELECT ID, VALOR_TOTAL FROM ${P('ressarcimento_st_apuracao')} WHERE FILIAL = 1 AND ANO = 2026 AND MES = 8`);
	expect((await consulta.ler(SUP, ID)).nota_credito).toEqual({ notas: [], valor: 0, diferenca: -Number(VALOR_TOTAL) });
	const credito = await nota({ data: '2026-08-31', ent: 'E', tipo: 'C', itens: [{ produto: 401, quantidade: 1, cfop: '1.603', cst: '090', icms: Number(VALOR_TOTAL) }] });
	expect((await consulta.ler(SUP, ID)).nota_credito).toEqual({ notas: [credito.numero], valor: Number(VALOR_TOTAL), diferenca: 0 });
	const [pr] = await ler(`SELECT ID FROM ${P('ressarcimento_st_apuracao')} WHERE FILIAL = 2 LIMIT 1`);
	expect((await consulta.ler(SUP, pr.ID)).nota_credito).toBeNull();
	expect((await consulta.avisos(SUP, pr.ID)).avisos.join(' ')).toContain('exportação');
});

test('compra com guia do desktop: só a alíquota é pedida', async () => {
	const compra = await nota({ data: '2026-09-02', ent: 'E', tipo: 'C', itens: [{ produto: 500, quantidade: 10, total: 1000, base_icms: 1000, icms: 120, cst: '000' }] });
	await inserir(`${SPED}.recuperacao_st`, { CHAVE_MVTO_ULT: compra.id, ITEM: 1, PRODUTO: 500, GERADO_POR: 'GUIA', VALOR_ICMS_ST: 80, ALIQ_ST_ULT_E: 0 });
	await venda(500, '2026-09-10', 5);
	const set = await servico.apurar(SUP, { filial: 1, ano: 2026, mes: 9 });
	const [c] = (await consulta.compras(SUP, set.id)).data;
	expect(c).toMatchObject({ origem: 'PENDENTE', so_aliquota: true });
	await servico.informar(SUP, c.codigo, { aliquota_st: 18 });
	expect(await servico.apurar(SUP, { filial: 1, ano: 2026, mes: 9 })).toMatchObject({ PENDENTES: 0, VALOR_ICMS: 60, VALOR_ST: 40 });
});

test('SPED Fiscal: só com o parâmetro ligado, só o mês fechado, e o C176 fecha com a apuração', async () => {
	expect(await sped.ler(1, 2026, 1)).toBeNull();
	await con.query(`REPLACE INTO ${P('empresa_parametros')} (empresa_id, ressarcimento_st_saxweb, sped_ajuste_ressarc_st) VALUES (1, 'S', 'RS020000')`);
	expect((await lerParametros(1)).ajusteRessarcimentoSt).toBe('RS020000');
	const jan = await sped.ler(1, 2026, 1);
	expect(jan).toMatchObject({ ajusteRs: false, apuracao: { UF: 'RS', SITUACAO: 'FECHADA', PROTOCOLO: 'P-1' } });
	expect(Number(jan.apuracao.VALOR_TOTAL)).toBe(1836);
	expect(new Set(jan.linhas.map((l) => l.MODELO_ULT_E))).toEqual(new Set(['55']));
	const porItem = new Map();
	for (const l of jan.linhas) { const k = `${l.CHAVE_MVTO_SAI}|${l.ITEM_SAI}`; porItem.set(k, [...(porItem.get(k) || []), l]); }
	const c176 = [...porItem.values()].flatMap((ls) => sped.montarC176({ NUMERO_NF: 1, DATA_EMISSAO: '2026-01-31' }, ls, Number(ls[0].QTDE_SAI), 1, new Referencias()));
	expect(c176.reduce((s, r) => s + r.QUANT_ULT_E, 0)).toBe(51);
	expect(c176.reduce((s, r) => s + r.QUANT_ULT_E * (r.VL_UNIT_ICMS_ULT_E + r.VL_UNIT_RES), 0)).toBeCloseTo(1836, 2);
	expect(c176[0]).toMatchObject({ VL_UNIT_ULT_E: 170, VL_UNIT_BC_ST: 200, VL_UNIT_ICMS_ULT_E: 30.6, VL_UNIT_RES: 5.4, COD_RESP_RET: '2' });
	expect(await sped.ler(1, 2026, 7)).toMatchObject({ apuracao: { SITUACAO: 'ABERTA' }, linhas: [] });
	expect(await sped.ler(1, 2020, 1)).toMatchObject({ apuracao: null, linhas: [] });
	await con.query(`DELETE FROM ${P('empresa_parametros')} WHERE empresa_id = 1`);
});

test('ADRC-ST: confere, gera, detecta nota mudada, troca o gerado e só aceita substituto depois do envio', async () => {
	const PUBLICO = (t) => T('publico', t);
	const CNPJ = '11222333000262';
	const chaveDe = (uf, cnpj) => (num, data) => { const c = `${uf}${data.slice(2, 4)}${data.slice(5, 7)}${cnpj}55001${String(num).padStart(9, '0')}1${String(num).padStart(8, '0')}`; return { CHAVE_NFE: c + digitoChave(c) }; };
	await con.query(`UPDATE ${P('empresas')} SET CNPJ = '11.222.333/0002-62', INSCRICAO = '123.45678-50', RAZAO_SOCIAL = 'Empresa PR Teste Ltda' WHERE FILIAL = 2`);
	await con.query(`REPLACE INTO ${PUBLICO('class_fiscal')} (CODIGO, NCM) VALUES (7001, '85362000')`);
	await con.query(`REPLACE INTO ${PUBLICO('cad_prod')} (CODIGO, DESCRICAO, CLASS_FISCAL, CEST) VALUES (700, 'Disjuntor "63 A"', 7001, '')`);
	await con.query(`DELETE FROM ${PUBLICO('unid_prod')} WHERE PRODUTO = 700; INSERT INTO ${PUBLICO('unid_prod')} (PRODUTO, ITEM, SIGLA, FATOR_QTDE, FATOR_VAL) VALUES (700, 1, 'UN', 1, 1); DELETE FROM ${PUBLICO('cad_cest')} WHERE NCM = '85362000'`);
	await con.query(`REPLACE INTO ${PUBLICO('cad_forn')} (CODIGO, RAZAO_SOCIAL, FIS_JUR, CNPJ, ESTADO) VALUES (7001, 'Fornecedor Teste', 'J', '11.444.777/0001-61', 'SC'); REPLACE INTO ${PUBLICO('cad_clie')} (CODIGO, NOME, FIS_JUR, CPF, ESTADO) VALUES (7001, 'Cliente Teste', 'J', '11.444.777/0001-61', 'SP')`);
	const fornecedor = (uf, cnpj) => (...x) => ({ ...chaveDe(uf, cnpj)(...x), CODIGO_CLI_FOR: 7001 });
	const cliente = (...x) => ({ ...chaveDe(41, CNPJ)(...x), CODIGO_CLI_FOR: 7001, ESTADO_CLI_FOR: 'SP' });
	const c = { filial: 2, ent: 'E', tipo: 'C', cabecalho: fornecedor(42, '11444777000161') };
	const st = { produto: 700, quantidade: 10, cst: '010', cfop: '2.403', total: 1000, base_icms: 1000, icms: 120, base_st: 1400, st: 153 };
	const compra = await nota({ ...c, data: '2026-10-02', itens: [st] });
	await nota({ ...c, data: '2026-10-03', itens: [{ ...st, cst: '060', icms: 0, base_icms: 0, base_st: 0, st: 0 }], xml: xmlRetido([{ total: 1000, base: 1500 }]) });
	await nota({ filial: 2, data: '2026-10-20', tipo: 'D', referencia: compra.id, itens: [{ ...st, cfop: '6.411', quantidade: 2, total: 200 }], cabecalho: (...x) => ({ ...chaveDe(41, CNPJ)(...x), CLI_FOR: 'F', CODIGO_CLI_FOR: 7001, ESTADO_CLI_FOR: 'SC' }) });
	const vendida = await venda(700, '2026-10-10', 5, { filial: 2, item: { icms: 60, total: 750 }, cabecalho: cliente });
	await nota({ filial: 2, data: '2026-10-12', ent: 'E', tipo: 'D', referencia: vendida.id, itens: [{ produto: 700, quantidade: 1, cfop: '2.411', cst: '000', total: 150, icms: 12 }], cabecalho: (...x) => ({ ...chaveDe(41, CNPJ)(...x), CLI_FOR: 'C', CODIGO_CLI_FOR: 7001 }) });
	await venda(701, '2026-10-15', 1, { filial: 2, item: { cfop: '5.405', cst: '060' }, cabecalho: () => ({ PARA_CONSUMO: 'S' }) });

	const mes = { filial: 2, ano: 2026, mes: 10 };
	const ap = await servico.apurar(SUP, mes);
	expect(ap).toMatchObject({ PENDENTES: 0, ITENS: 1, VALOR_TOTAL: 108.52 }); // (273 - 54,60 + 270) / 18 = 27,13; 27,13 × 4
	await expect(adrc.conferir(RAFAEL(), ap.id)).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	// Sem CEST no cadastro nem na tabela do NCM: aponta o produto e não grava
	expect((await adrc.conferir(SUP, ap.id)).erros.map((e) => e.mensagem)).toEqual(['Produto P700: campo CEST não preenchido (informe no cadastro do produto)']);
	await expect(adrc.gerar(SUP, ap.id)).rejects.toMatchObject({ tipo: 'invalido', erros: [expect.objectContaining({ registro: '1000' })] });
	expect((await adrc.listar(SUP, ap.id)).data).toEqual([]);

	await inserir(PUBLICO('cad_cest'), { NCM: '85362000', CEST: '1200100' });
	const conferido = await adrc.conferir(SUP, ap.id);
	expect(conferido).toMatchObject({ finalidade: 'ORIGINAL', valor: 108.52, erros: [] });
	expect(conferido.avisos.join(' ')).toMatch(/1 nota\(s\) para consumidor final/);
	expect(conferido.avisos.join(' ')).toMatch(new RegExp(`sem o XML guardado.*notas ${compra.numero}\\)`));

	const gerado = await adrc.gerar(SUP, ap.id);
	const { nome, texto } = await adrc.ler(SUP, ap.id, gerado.codigo);
	expect(nome).toBe(`ADRCST_${CNPJ}_102026_${gerado.codigo}`);
	expect(validar(texto.toString('utf8'))).toEqual([]);
	const partes = texto.toString('utf8').split('\r\n');
	expect(partes.map((l) => l.slice(0, 4))).toEqual(['0000', '1000', '1100', '1110', '1110', '1120', '1300', '1310', '1320', '1999', '9000', '9999', '']);
	expect(partes[1]).toBe('1000|0|P700|||85362000|1200100|Disjuntor 63 A|UN|18,00||18,000|4,000');
	expect(partes[3]).toContain('|11444777000161|SC|11222333000262|PR|6403|1|UN|10,000|100,00|1400,00|273,00');
	expect(partes[4]).toContain('|60|');
	expect(partes[5]).toContain('|11444777000161|SC|6411|1|UN|2,000|100,00|280,00|54,60|');
	expect(partes[7]).toContain('|11444777000161|SP|6102|1|UN|5,000|150,00|60,00');
	expect((await adrc.listar(SUP, ap.id))).toMatchObject({ finalidade_sugerida: 'ORIGINAL', data: [{ codigo: gerado.codigo, situacao: 'GERADO', valor: 108.52, linhas: 12, desatualizado: false }] });

	// Nota nova depois da apuração: pede para apurar de novo
	const nova = await venda(700, '2026-10-16', 1, { filial: 2, item: { icms: 18, total: 150 }, cabecalho: cliente });
	await expect(adrc.gerar(SUP, ap.id)).rejects.toMatchObject({ tipo: 'em_uso', message: expect.stringContaining(String(nova.numero)) });
	await servico.apurar(SUP, mes);
	const segundo = await adrc.gerar(SUP, ap.id);
	expect(segundo.valor).toBe(135.65);
	expect((await adrc.listar(SUP, ap.id)).data.map((x) => x.situacao)).toEqual(['GERADO', 'SUBSTITUIDO']);

	// Resposta do portal: só no arquivo mais novo, com recibo e protocolo; o protocolo vai para o mês
	const informar = (x, corpo) => adrc.informar(SUP, ap.id, x, corpo);
	const situacoes = async () => (await adrc.listar(SUP, ap.id)).data.map((x) => x.situacao);
	await expect(informar(segundo.codigo, { situacao: 'ENVIADO' })).rejects.toMatchObject({ tipo: 'invalido' });
	await expect(informar(segundo.codigo, { situacao: 'VALIDADO', protocolo: ' ' })).rejects.toMatchObject({ tipo: 'invalido' });
	await expect(informar(segundo.codigo, { situacao: 'SUBSTITUIDO' })).rejects.toMatchObject({ tipo: 'invalido' });
	await expect(informar(gerado.codigo, { situacao: 'ENVIADO', recibo: 'R1' })).rejects.toMatchObject({ tipo: 'em_uso', message: expect.stringContaining('mais novo') });
	await expect(adrc.informar(RAFAEL(), ap.id, segundo.codigo, { situacao: 'ENVIADO', recibo: 'R1' })).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	expect(await informar(segundo.codigo, { situacao: 'ENVIADO', recibo: 'R1' })).toMatchObject({ situacao: 'ENVIADO', recibo: 'R1', protocolo: '' });
	expect((await adrc.listar(SUP, ap.id))).toMatchObject({ aberta: true, finalidade_sugerida: 'SUBSTITUTO', data: [{ situacao: 'ENVIADO', aceita_retorno: true }, { aceita_retorno: false }] });
	await informar(segundo.codigo, { situacao: 'GERADO' });
	expect((await adrc.listar(SUP, ap.id)).data[0]).toMatchObject({ situacao: 'GERADO', recibo: '', desatualizado: false });
	await informar(segundo.codigo, { situacao: 'VALIDADO', recibo: 'R1', protocolo: 'P1' });
	expect(await apuracao(ap.id)).toMatchObject({ PROTOCOLO: 'P1' });
	await expect(adrc.gerar(SUP, ap.id, { finalidade: 'ORIGINAL' })).rejects.toMatchObject({ tipo: 'invalido' });
	const substituto = await adrc.gerar(SUP, ap.id);
	expect(substituto).toMatchObject({ finalidade: 'SUBSTITUTO' });
	expect(substituto.avisos.join(' ')).toMatch(/já tem protocolo/);
	expect(await situacoes()).toEqual(['GERADO', 'VALIDADO', 'SUBSTITUIDO']);
	// O substituto aceito toma o lugar do anterior; desfazer devolve o anterior
	await informar(substituto.codigo, { situacao: 'VALIDADO', protocolo: 'P2' });
	expect(await situacoes()).toEqual(['VALIDADO', 'SUBSTITUIDO', 'SUBSTITUIDO']);
	expect((await apuracao(ap.id)).PROTOCOLO).toBe('P2');
	await informar(substituto.codigo, { situacao: 'REJEITADO' });
	expect(await situacoes()).toEqual(['REJEITADO', 'VALIDADO', 'SUBSTITUIDO']);
	expect((await apuracao(ap.id)).PROTOCOLO).toBe('P1');
	await informar(substituto.codigo, { situacao: 'VALIDADO', protocolo: 'P2' });

	await expect(adrc.ler(SUP, ap.id, 999999)).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	const [doRs] = await ler(`SELECT ID FROM ${P('ressarcimento_st_apuracao')} WHERE FILIAL = 1 LIMIT 1`);
	await expect(adrc.conferir(SUP, doRs.ID)).rejects.toMatchObject({ tipo: 'invalido' });
	const [marco] = await ler(`SELECT ID FROM ${P('ressarcimento_st_apuracao')} WHERE FILIAL = 2 AND MES = 3`);
	await con.query(`UPDATE ${P('ressarcimento_st_apuracao')} SET SITUACAO = 'FECHADA' WHERE ID = ?`, [marco.ID]);
	await expect(adrc.gerar(SUP, marco.ID)).rejects.toMatchObject({ tipo: 'em_uso' });
	// Compra de mês fechado: a apuração seguinte completa o item e o CST do XML, sem mexer nos valores
	const [antes] = await ler(`SELECT * FROM ${P('ressarcimento_st_entrada')} WHERE PRODUTO = 600 AND ORIGEM = 'XML' ORDER BY ID LIMIT 1`);
	await con.query(`UPDATE ${P('ressarcimento_st_entrada')} SET NUMERO_ITEM_XML = NULL, CST_NOTA = NULL, QUANTIDADE_DEVOLVIDA = 9 WHERE ID = ?`, [antes.ID]);
	await servico.apurar(SUP, { filial: 2, ano: 2026, mes: 4 });
	expect((await ler(`SELECT NUMERO_ITEM_XML, CST_NOTA, QUANTIDADE_DEVOLVIDA, VALOR_ICMS FROM ${P('ressarcimento_st_entrada')} WHERE ID = ?`, [antes.ID]))[0]).toMatchObject({ NUMERO_ITEM_XML: 1, CST_NOTA: '60', QUANTIDADE_DEVOLVIDA: '9.0000000', VALOR_ICMS: antes.VALOR_ICMS });
	await con.query(`UPDATE ${P('ressarcimento_st_apuracao')} SET SITUACAO = 'ABERTA' WHERE ID = ?`, [marco.ID]);
});

test('PR: fecha com o protocolo do arquivo, guia da compra e valores para o SPED Fiscal', async () => {
	const [ap] = await ler(`SELECT * FROM ${P('ressarcimento_st_apuracao')} WHERE FILIAL = 2 AND ANO = 2026 AND MES = 10`);
	await con.query(`UPDATE ${P('ressarcimento_st_apuracao')} SET SITUACAO = 'FECHADA' WHERE FILIAL = 2 AND ID <> ?`, [ap.ID]); // os meses anteriores não são deste teste
	await servico.apurar(SUP, { filial: 2, ano: 2026, mes: 10 });
	const SEM = { SITUACAO: 'REJEITADO', PROTOCOLO: null };
	await con.query(`REPLACE INTO ${P('empresa_parametros')} (empresa_id, ressarcimento_st_saxweb, sped_ajuste_ressarc_st) VALUES (2, 'S', 'PR020211')`);
	const [aceito] = await ler(`SELECT ID, VALOR_OUTRA_UF valor FROM ${P('ressarcimento_st_arquivo')} WHERE ID_APURACAO = ? AND SITUACAO = 'VALIDADO'`, [ap.ID]);
	const trocar = (x) => con.query(`UPDATE ${P('ressarcimento_st_arquivo')} SET ? WHERE ID = ?`, [x, aceito.ID]);
	await trocar(SEM);
	await expect(servico.fechar(SUP, ap.ID, { protocolo: 'DIGITADO' })).rejects.toMatchObject({ tipo: 'em_uso', message: expect.stringContaining('Falta o protocolo') });
	// Sem pedir a recuperação: fecha, e o SPED não tem protocolo
	expect(await servico.fechar(SUP, ap.ID, { sem_protocolo: true })).toMatchObject({ SITUACAO: 'FECHADA', PROTOCOLO: null });
	expect(await sped.ler(2, 2026, 10)).toMatchObject({ apuracao: { PROTOCOLO: null }, arquivo: null });
	await servico.reabrir(SUP, ap.ID);
	await trocar({ SITUACAO: 'VALIDADO', PROTOCOLO: 'P2', VALOR_OUTRA_UF: 1 });
	await expect(servico.fechar(SUP, ap.ID, {})).rejects.toMatchObject({ tipo: 'em_uso', message: expect.stringContaining('substituto') });
	await trocar({ VALOR_OUTRA_UF: aceito.valor });

	// Guia: só quando a empresa recolheu o ST; muda o arquivo, não o cálculo
	const [compra] = await ler(`SELECT E.* FROM ${P('ressarcimento_st_entrada')} E WHERE E.PRODUTO = 700 ORDER BY E.ID LIMIT 1`);
	const guia = { tipo: 'GNRE', numero: '123', emissao: '2026-10-02', pagamento: '2026-10-02', codigo: '100099', valor: 273 };
	await expect(servico.guia(SUP, compra.ID, guia)).rejects.toMatchObject({ tipo: 'invalido', message: expect.stringContaining('fornecedor') });
	await con.query(`UPDATE ${P('ressarcimento_st_entrada')} SET RESPONSAVEL = 'PROPRIO_DECLARANTE' WHERE ID = ?`, [compra.ID]);
	await expect(servico.guia(SUP, compra.ID, { ...guia, tipo: 'X', numero: '12345678901234567', emissao: '2026-02-30', valor: 0 })).rejects.toMatchObject({ tipo: 'invalido', message: expect.stringMatching(/tipo da guia.*16 algarismos.*emissão.*valor da guia/) });
	await expect(servico.guia(RAFAEL(), compra.ID, guia)).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	await servico.guia(SUP, compra.ID, guia);
	expect((await consulta.compras(SUP, ap.ID, {})).data.find((c) => c.codigo === Number(compra.ID))).toMatchObject({ pede_guia: true, guia });

	expect(await servico.fechar(SUP, ap.ID, {})).toMatchObject({ SITUACAO: 'FECHADA', PROTOCOLO: 'P2' });
	expect(await sped.ler(2, 2026, 10)).toMatchObject({ apuracao: { PROTOCOLO: 'P2' }, arquivo: { PROTOCOLO: 'P2', VALOR: aceito.valor } });
	await expect(servico.guia(SUP, compra.ID, guia)).rejects.toMatchObject({ tipo: 'em_uso' });
	await expect(adrc.informar(SUP, ap.ID, aceito.ID, { situacao: 'REJEITADO' })).rejects.toMatchObject({ tipo: 'em_uso', message: expect.stringContaining('fechado') });

	// H030: médias das compras que cobrem o estoque da véspera; produto sem ST fica fora
	const medias = await mediasDoEstoque(2, '2026-10-31', [{ produto: 700, quantidade: 15 }, { produto: 999, quantidade: 1 }]);
	expect([...medias.keys()]).toEqual([700]);
	expect(medias.get(700)).toMatchObject({ cobre: true, semValor: [], semNenhum: false });
	const m = medias.get(700);
	expect([m.icms, m.st, m.base_st].every((v) => v > 0)).toBe(true);
	expect((await mediasDoEstoque(2, '2026-10-31', [{ produto: 700, quantidade: 5000 }])).get(700).cobre).toBe(false);
	expect((await mediasDoEstoque(2, '2026-09-30', [{ produto: 700, quantidade: 1 }])).size).toBe(0);
	await con.query(`DELETE FROM ${P('empresa_parametros')} WHERE empresa_id = 2`);
});
