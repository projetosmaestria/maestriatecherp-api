/*
 * Solicitações de compra, situação "Em compra" (decisões de 13/11/2026), contra o ambiente demo (dados FICTÍCIOS criados
 * pelo próprio teste), com a API carregada em processo (supertest): a regra da situação calculada em SQL (faturamento parcial,
 * total, várias notas, pedido apagado pelo faturamento, baixado com e sem nota, cancelado pelo desktop e pela web, reprovado,
 * vínculo direto e vínculo pela cotação), "Voltar para aguardando" individual e em lote, vincular/desvincular, as permissões
 * dos endpoints do aplicativo (343.02) e os avisos do sino (entrou em compra, voltou para aguardando e a rotina de atendidas).
 *
 *   node --no-turbo-escape node_modules/jest/bin/jest.js -c jest.dourado.config.js test/integracao/solicitacao_em_compra
 *
 * Tudo o que o teste grava (solicitações, orçamentos/pedidos, cotação, notas, vínculos, avisos e a permissão de teste) é
 * apagado no fim.
 */
const path = require('path');

const host = process.env.DEMO_DB_HOST || '127.0.0.1';
if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error('Este teste só roda no MySQL local do demo.');
Object.assign(process.env, { NODE_ENV: 'test', SAX_SEM_CRON: '1', MULTI_EMPRESA: 'N', DB_HOST: host, DB_PORT: process.env.DEMO_DB_PORT || '3307', DB_PREFIX: 'demo', COD_HASHED: '0' });
for (const v of ['PLUGZAPI_INSTANCIA', 'PLUGZAPI_TOKEN', 'PLUGZAPI_CLIENT_TOKEN', 'PLUGZAPI_TEST']) if (process.env[v] === undefined) process.env[v] = '';
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const jwt = require('jsonwebtoken');
const request = require('supertest');
const u = require('../../demo/dados/util');
const { tokenAplicacao } = require('../../demo/token');

const MARCA = `Teste dourado em compra ${Date.now().toString(36)}`;
const T = (banco, tabela) => u.T(banco, tabela);
let app;
let token;
let produtos = [];
let avisoInicial = 0;
let permissaoCriada = false;
const criadas = { solicitacoes: [], orcamentos: [], notas: [], cotacoes: [] };

async function chamar(metodo, rota, corpo, usuario = 1) {
	let r = request(app)[metodo](rota).set('token-api-sax', token).set('x-access-token', jwt.sign({ codigo: usuario }, process.env.SECRET));
	if (corpo !== undefined) r = r.send(corpo);
	return r;
}
const dia = (n) => u.dia(n);

async function solicitar(produto, quantidade, solicitante = 2) {
	const r = await chamar('post', '/solicitacoes_compra/', { filial: 1, solicitante, itens: [{ produto, quantidade, observacao: MARCA }] });
	expect(r.status).toBe(201);
	criadas.solicitacoes.push(r.body.codigo);
	return r.body.codigo;
}

/** Orçamento em aberto pela Necessidade de compra, ligando a solicitação aguardando do produto (vínculo direto, origem N). */
async function orcamento(produto, quantidade, fornecedor = 7) {
	const r = await chamar('post', '/necessidade_compra/orcamentos', { filial: 1, setor: 2, comprador: 3, vincular_solicitacoes: true, grupos: [{ fornecedor, itens: [{ produto, quantidade }] }] });
	expect(r.status).toBe(201);
	const codigo = r.body.codigos[0];
	criadas.orcamentos.push(codigo);
	return { codigo, vinculadas: r.body.solicitacoes_vinculadas };
}

async function virarPedido(codigo) {
	expect((await chamar('post', `/orcamentos_compra/${codigo}/aprovar`, { origem: 'web' })).status).toBe(200);
	expect((await chamar('post', `/orcamentos_compra/${codigo}/finalizar`, {})).status).toBe(200);
	await u.sql(`UPDATE ${T('principal', 'cad_comp')} SET DATA_RECEB = ? WHERE CODIGO = ?`, [dia(5), codigo]);
}

/** Nota de entrada como o faturamento do desktop: cad_nf + item + pedidos_nf + QTDE_FATURADA + situação do pedido. */
async function faturar(pedido, produto, quantidade, { entrada, numero, situacao = 'FP', cancelada = 'N' }) {
	const [transacao] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'transacoes')} WHERE ENT_SAI = 'E' AND FILIAL = 1 ORDER BY CODIGO LIMIT 1`);
	const [serie] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'series')} ORDER BY CODIGO LIMIT 1`);
	const r = await u.sql(`INSERT INTO ${T('principal', 'cad_nf')} SET FILIAL = 1, SERIE = ?, NUMERO_NF = ?, TRANSACAO = ?, CLI_FOR = 'F', CODIGO_CLI_FOR = 7,
		DATA_EMISSAO = ?, DATA_SAIDA_ENTRADA = ?, DATA_CADASTRO = ?, SITUACAO_NFE = 'N', CANCELADA = ?, TOTAL_PRODUTOS = 0, TOTAL_NF = 0, VAL_PROD_MANIP = 0, VEND1 = 3, OBSERVACOES = ?`,
	[serie.CODIGO, numero, transacao.CODIGO, entrada, entrada, entrada, cancelada, MARCA]);
	criadas.notas.push(r.insertId);
	await u.sql(`INSERT INTO ${T('principal', 'mvto_produtos')} SET CHAVE_MVTO = ?, ITEM = 1, TIPO = 'F', ENT_SAI = 'E', PRODUTO = ?, UNIDADE = 'UN', CFOP = '1.102',
		QUANTIDADE = ?, VALOR_UNITARIO = 0, TOTAL = 0, SETOR = 2, DATA_MVTO = ?, MOV_SALDO = 'N'`, [r.insertId, produto, quantidade, entrada]);
	await u.sql(`INSERT INTO ${T('principal', 'pedidos_nf')} (NF, PEDIDO, COMP_VEND, SINCRONIZADO) VALUES (?, ?, 'C', 0)`, [r.insertId, pedido]);
	if (cancelada !== 'S') await u.sql(`UPDATE ${T('principal', 'pro_comp')} SET QTDE_FATURADA = QTDE_FATURADA + ? WHERE ORDEM = ? AND PRODUTO = ?`, [quantidade, pedido, produto]);
	await u.sql(`UPDATE ${T('principal', 'cad_comp')} SET SITUACAO = ? WHERE CODIGO = ?`, [situacao, pedido]);
	return r.insertId;
}

const ler = async (codigo, usuario = 1) => {
	const r = await chamar('get', `/solicitacoes_compra/${codigo}`, undefined, usuario);
	expect(r.status).toBe(200);
	return r.body;
};
const gravada = async (codigo) => (await u.sql(`SELECT SITUACAO s, COALESCE(LIG_ID_COTACAO, 0) c FROM ${T('principal', 'solic_compra')} WHERE CODIGO = ?`, [codigo]))[0];
const vinculos = async (codigo) => (await u.sql(`SELECT ORCAMENTO o, ORIGEM g FROM ${T('principal', 'solic_compra_vinculo')} WHERE TIPO = 'P' AND SOLICITACAO = ?`, [codigo]));
const avisosDe = async (usuario) => u.sql(`SELECT TITULO t, HISTORICO h FROM ${T('xlog', 'avisoslog')} WHERE ID > ? AND USUARIO_ID = ? ORDER BY ID`, [avisoInicial, usuario]);

beforeAll(async () => {
	if (u.PREFIXO !== 'demo') throw new Error('Só nos bancos demo_*.');
	app = require('../../app');
	token = await tokenAplicacao();
	// Produtos fictícios sem nenhuma solicitação (o vínculo pela Necessidade de compra liga as aguardando do produto)
	produtos = (await u.sql(`SELECT p.CODIGO c FROM ${T('publico', 'cad_prod')} p
		WHERE p.ATIVO = 'S' AND COALESCE(p.GRADE, 0) = 0 AND EXISTS (SELECT 1 FROM ${T('publico', 'unid_prod')} un WHERE un.PRODUTO = p.CODIGO)
		  AND NOT EXISTS (SELECT 1 FROM ${T('principal', 'solic_compra')} s WHERE s.PRODUTO = p.CODIGO)
		ORDER BY p.CODIGO LIMIT 12`)).map((l) => l.c);
	if (produtos.length < 12) throw new Error('O demo precisa de 12 produtos sem solicitação de compra.');
	const [m] = await u.sql(`SELECT COALESCE(MAX(ID), 0) m FROM ${T('xlog', 'avisoslog')}`);
	avisoInicial = Number(m.m);
	const [tem] = await u.sql(`SELECT COUNT(*) n FROM ${T('principal', 'permissoes')} WHERE VENDEDOR = 5 AND OPCOES = '343.02'`);
	if (!Number(tem.n)) { await u.sql(`INSERT INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (5, '343.02')`); permissaoCriada = true; }
});

afterAll(async () => {
	const sols = criadas.solicitacoes.filter(Boolean);
	const orcs = criadas.orcamentos.filter(Boolean);
	if (criadas.cotacoes.length) {
		(await u.sql(`SELECT ORCAMENTO o FROM ${T('principal', 'for_cota')} WHERE COTACAO IN (?) AND ORCAMENTO > 0`, [criadas.cotacoes])).forEach((l) => orcs.push(l.o));
		for (const t of ['cotacao_fornecedor_resposta', 'cotacao_resposta_item', 'cotacao_complemento', 'valor_cota', 'for_cota', 'pro_cota', 'ser_cota']) {
			await u.sql(`DELETE FROM ${T('principal', t)} WHERE COTACAO IN (?)`, [criadas.cotacoes]).catch(() => {});
		}
		await u.sql(`DELETE FROM ${T('principal', 'cad_cota')} WHERE CODIGO IN (?)`, [criadas.cotacoes]);
	}
	if (criadas.notas.length) {
		await u.sql(`DELETE FROM ${T('principal', 'pedidos_nf')} WHERE NF IN (?)`, [criadas.notas]);
		await u.sql(`DELETE FROM ${T('principal', 'mvto_produtos')} WHERE TIPO = 'F' AND CHAVE_MVTO IN (?)`, [criadas.notas]);
		await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (?)`, [criadas.notas]);
	}
	if (orcs.length) {
		for (const t of ['pro_comp', 'par_comp', 'ser_comp']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORDEM IN (?)`, [orcs]);
		await u.sql(`DELETE FROM ${T('principal', 'observacao_compras')} WHERE ORCAMENTO_ID IN (?)`, [orcs]);
		await u.sql(`DELETE FROM ${T('principal', 'cad_comp')} WHERE CODIGO IN (?)`, [orcs]);
		await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'cad_comp' AND REGISTRO_ID IN (?)`, [orcs.map(String)]).catch(() => {});
	}
	if (sols.length) {
		await u.sql(`DELETE FROM ${T('principal', 'solic_compra_vinculo')} WHERE TIPO = 'P' AND SOLICITACAO IN (?)`, [sols]);
		await u.sql(`DELETE FROM ${T('principal', 'solic_compra_aviso')} WHERE TIPO = 'P' AND SOLICITACAO IN (?)`, [sols]);
		await u.sql(`DELETE FROM ${T('principal', 'solic_compra')} WHERE CODIGO IN (?)`, [sols]);
		await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'solic_compra' AND REGISTRO_ID IN (?)`, [sols.map(String)]).catch(() => {});
	}
	await u.sql(`DELETE FROM ${T('xlog', 'avisoslog')} WHERE ID > ? AND REGISTRO_TABELA IN ('solic_compra', 'cad_comp')`, [avisoInicial]).catch(() => {});
	if (permissaoCriada) await u.sql(`DELETE FROM ${T('principal', 'permissoes')} WHERE VENDEDOR = 5 AND OPCOES = '343.02'`);
	await u.fechar();
	const conexoes = require('../../databases/conexoes_empresa');
	const bancoEmpresa = require('../../utils/banco_empresa');
	await conexoes.obter(bancoEmpresa.empresaPadrao()).fechar().catch(() => {});
});

test('vínculo direto (Necessidade de compra), faturamento parcial, total com várias notas e o aviso de atendida', async () => {
	const [p] = produtos;
	const s = await solicitar(p, 10, 2);
	const { codigo: orc, vinculadas } = await orcamento(p, 10);
	expect(vinculadas).toBe(1);
	expect(await vinculos(s)).toEqual([{ o: orc, g: 'N' }]);
	expect((await gravada(s)).s).toBe('A'); // decisão 3: gravada atendida, como a cotação faz
	let r = await ler(s);
	expect(r).toMatchObject({ situacao_calculada: 'C', situacao_gravada: 'A', compra: { numero: orc, tipo: 'O', origem: 'vinculo', situacao: 'EA' } });
	expect(r.linha_situacao).toBe(`orçamento ${orc} · aguardando aprovação`);
	expect((await avisosDe(2)).map((a) => a.t)).toContain(`Solicitação de compra ${s} em compra`);

	await virarPedido(orc);
	r = await ler(s);
	expect(r.compra).toMatchObject({ tipo: 'P', situacao: 'AI', previsao_entrega: dia(5) });

	// Parcial: 4 de 10, continua em compra (e a nota cancelada não conta)
	await faturar(orc, p, 4, { entrada: dia(-3), numero: 99101 });
	await faturar(orc, p, 6, { entrada: dia(-1), numero: 99199, cancelada: 'S' });
	r = await ler(s);
	expect(r.situacao_calculada).toBe('C');
	expect(r.compra).toMatchObject({ quantidade_pedida: 10, quantidade_recebida: 4, notas: 1 });
	expect(r.recebido_texto).toMatch(/^recebido 4 de 10/);
	expect(r.faturamento).toHaveLength(2);
	expect(r.faturamento.find((n) => n.cancelada)).toBeTruthy();
	// Em compra: não volta para aguardando nem pode ser excluída
	let x = await chamar('post', '/solicitacoes_compra/situacao', { codigos: [`P-${s}`], situacao: 'W' });
	expect(x.status).toBe(409);
	expect(x.body.impedidas[0].motivo).toMatch(/Desvincular/);
	x = await chamar('post', '/solicitacoes_compra/excluir', { codigos: [`P-${s}`] });
	expect(x.status).toBe(409);

	// Total com a segunda nota (entrada mais nova): atendida, data da última nota
	await faturar(orc, p, 6, { entrada: dia(-2), numero: 99102 });
	r = await ler(s);
	expect(r.situacao_calculada).toBe('A');
	expect(r.atendimento).toMatchObject({ por_nota: true, data: dia(-2) });
	expect(r.data_atendimento).toBe(dia(-2));
	expect(r.bloqueio_voltar_aguardando).toMatch(/atendida pela nota/);

	// Listagem: filtro pela situação calculada e contagem
	const lista = await chamar('get', `/solicitacoes_compra/?situacao=A&texto=${encodeURIComponent(MARCA)}&limit=50`);
	expect(lista.status).toBe(200);
	expect(lista.body.data.map((l) => l.codigo)).toContain(s);
	const pendentes = await chamar('get', `/solicitacoes_compra/?texto=${encodeURIComponent(MARCA)}&somente_total=1`);
	expect(pendentes.status).toBe(200);

	// Rotina de 10 minutos: avisa "atendida pela nota" uma vez só
	const cron = require('../../services/compras/solicitacao_aviso_cron');
	await cron.executar();
	const avisos = (await avisosDe(2)).filter((a) => a.t === `Solicitação de compra ${s} atendida`);
	expect(avisos).toHaveLength(1);
	expect(avisos[0].h).toMatch(/foi atendida pela nota \d+-99102/);
	await cron.executar();
	expect((await avisosDe(2)).filter((a) => a.t === `Solicitação de compra ${s} atendida`)).toHaveLength(1);
	const [reg] = await u.sql(`SELECT AVISADO a, DATE_FORMAT(DATA_ATENDIMENTO, '%Y-%m-%d') d FROM ${T('principal', 'solic_compra_aviso')} WHERE TIPO = 'P' AND SOLICITACAO = ?`, [s]);
	expect(reg).toEqual({ a: 'S', d: dia(-2) });
});

test('pedido apagado pelo faturamento e baixado com nota contam como atendida; baixado sem nota volta a aguardar', async () => {
	const [, p1, p2, p3] = produtos;
	// Apagado pelo faturamento (transacoes.EXCLUIR_PEDIDO = 'S'): sobra só pedidos_nf
	const sApagado = await solicitar(p1, 10, 3);
	const { codigo: oApagado } = await orcamento(p1, 10);
	await virarPedido(oApagado);
	await faturar(oApagado, p1, 3, { entrada: dia(-4), numero: 99103 });
	await u.sql(`DELETE FROM ${T('principal', 'pro_comp')} WHERE ORDEM = ?`, [oApagado]);
	await u.sql(`DELETE FROM ${T('principal', 'cad_comp')} WHERE CODIGO = ?`, [oApagado]);
	let r = await ler(sApagado);
	expect(r.situacao_calculada).toBe('A');
	expect(r.compra).toMatchObject({ existe: false, situacao_nome: 'Apagado pelo faturamento', tipo: 'P' });
	expect(r.data_atendimento).toBe(dia(-4));

	// Baixado (BM) com nota e QTDE_FATURADA menor: atendida (decisão 6)
	const sBaixadoNota = await solicitar(p2, 10, 3);
	const { codigo: oBaixadoNota } = await orcamento(p2, 10);
	await virarPedido(oBaixadoNota);
	await faturar(oBaixadoNota, p2, 2, { entrada: dia(-5), numero: 99104, situacao: 'BM' });
	r = await ler(sBaixadoNota);
	expect(r.situacao_calculada).toBe('A');
	expect(r.atendimento.data).toBe(dia(-5));

	// Baixado sem nota: aguardando com o aviso; "Voltar para aguardando" desfaz o vínculo
	const sBaixado = await solicitar(p3, 10, 3);
	const { codigo: oBaixado } = await orcamento(p3, 10);
	await virarPedido(oBaixado);
	await u.sql(`UPDATE ${T('principal', 'cad_comp')} SET SITUACAO = 'BM' WHERE CODIGO = ?`, [oBaixado]);
	r = await ler(sBaixado);
	expect(r).toMatchObject({ situacao_calculada: 'W', situacao_gravada: 'A', aviso_compra: `pedido ${oBaixado} baixado sem entrada` });
	expect(r.bloqueio_voltar_aguardando).toBeNull();
	const x = await chamar('post', '/solicitacoes_compra/situacao', { codigos: [`P-${sBaixado}`], situacao: 'W' });
	expect(x.status).toBe(200);
	expect(await gravada(sBaixado)).toEqual({ s: 'W', c: 0 });
	expect(await vinculos(sBaixado)).toEqual([]);
	r = await ler(sBaixado);
	expect(r.situacao_calculada).toBe('W');
	expect(r.compra).toBeNull();
	expect((await avisosDe(3)).map((a) => a.h).join(' ')).toMatch(new RegExp(`pedido ${oBaixado} baixado sem entrada`));
});

test('cancelado pelo desktop (aviso) e "Voltar para aguardando" em lote; cancelado e reprovado pela web voltam na hora', async () => {
	const [, , , , p4, p5, p6, p7] = produtos;
	// Desktop: só a situação do pedido muda; a solicitação continua gravada A
	const sDesk1 = await solicitar(p4, 5, 4);
	const sDesk2 = await solicitar(p5, 5, 4);
	const { codigo: o1 } = await orcamento(p4, 5);
	const { codigo: o2 } = await orcamento(p5, 5);
	await virarPedido(o1);
	await u.sql(`UPDATE ${T('principal', 'cad_comp')} SET SITUACAO = 'CA' WHERE CODIGO IN (?)`, [[o1, o2]]);
	expect((await ler(sDesk1)).aviso_compra).toBe(`pedido ${o1} cancelado`);
	expect((await ler(sDesk2)).aviso_compra).toBe(`orçamento ${o2} cancelado`);
	const lote = await chamar('post', '/solicitacoes_compra/situacao', { codigos: [`P-${sDesk1}`, `P-${sDesk2}`], situacao: 'W' });
	expect(lote.status).toBe(200);
	expect(lote.body.message).toBe('2 solicitações voltaram para aguardando.');
	expect((await gravada(sDesk1)).s).toBe('W');
	// Já aguardando: tudo ou nada
	const de_novo = await chamar('post', '/solicitacoes_compra/situacao', { codigos: [`P-${sDesk1}`], situacao: 'W' });
	expect(de_novo.status).toBe(409);

	// Web: cancelar o pedido devolve a solicitação para aguardando na hora, com histórico e aviso
	const sWeb = await solicitar(p6, 5, 5);
	const { codigo: o3 } = await orcamento(p6, 5);
	await virarPedido(o3);
	const c = await chamar('post', `/orcamentos_compra/${o3}/cancelar`, { motivo: 'Teste dourado: fornecedor sem estoque.' });
	expect(c.status).toBe(200);
	expect(c.body.solicitacoes_devolvidas).toEqual([`P-${sWeb}`]);
	expect(await gravada(sWeb)).toEqual({ s: 'W', c: 0 });
	expect(await vinculos(sWeb)).toEqual([]);
	expect((await ler(sWeb)).situacao_calculada).toBe('W');
	expect((await avisosDe(5)).map((a) => a.h).join(' ')).toMatch(new RegExp(`voltou para aguardando: pedido ${o3} cancelado`));
	const [hist] = await u.sql(`SELECT DESCRICAO d FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'solic_compra' AND REGISTRO_ID = ? ORDER BY ID DESC LIMIT 1`, [String(sWeb)]).catch(() => [{}]);
	if (hist && hist.d !== undefined) expect(String(hist.d)).toMatch(/voltou para aguardando/);

	// Web: reprovar o orçamento também devolve
	const sRep = await solicitar(p7, 5, 5);
	const { codigo: o4 } = await orcamento(p7, 5);
	const rep = await chamar('post', `/orcamentos_compra/${o4}/reprovar`, { origem: 'web', motivo: 'Teste dourado: preço alto.' });
	expect(rep.status).toBe(200);
	expect((await gravada(sRep)).s).toBe('W');
	expect((await avisosDe(5)).map((a) => a.h).join(' ')).toMatch(new RegExp(`orçamento ${o4} reprovado`));
});

test('vínculo pela cotação (orçamento gerado), vincular e desvincular à mão', async () => {
	const [, , , , , , , , p8, p9] = produtos;
	const s = await solicitar(p8, 30, 2);
	let r = await chamar('post', '/cotacoes_compra/', {
		filial: 1, comprador: 3, setor: 2, centro_custo: 0, prazo_resposta: `${dia(3)} 17:00`, mensagem_fornecedor: '', observacoes: MARCA,
		itens: [{ produto: p8, quantidade: 30, solicitacao: s }], fornecedores: [{ fornecedor: 5 }, { fornecedor: 11 }],
	});
	expect(r.status).toBe(201);
	const cot = u.idDe(r.body);
	criadas.cotacoes.push(cot);
	expect((await chamar('put', `/cotacoes_compra/${cot}/respostas/5`, { contato_nome: 'Ana', prazos_dias: '28', tipo_frete: 'C', prazo_entrega_dias: 7, itens: [{ produto: p8, preco: 18.9 }] })).status).toBe(200);
	expect((await chamar('put', `/cotacoes_compra/${cot}/respostas/11`, { contato_nome: 'Vendas', prazos_dias: '30', tipo_frete: 'C', prazo_entrega_dias: 9, itens: [{ produto: p8, preco: 21.4 }] })).status).toBe(200);
	expect((await chamar('post', `/cotacoes_compra/${cot}/marcar_menores`, {})).status).toBe(200);
	expect((await chamar('post', `/cotacoes_compra/${cot}/gerar_orcamentos`, { tipo_recebimento: 2 })).status).toBe(201);
	const [{ o: orc }] = await u.sql(`SELECT ORCAMENTO o FROM ${T('principal', 'for_cota')} WHERE COTACAO = ? AND ORCAMENTO > 0`, [cot]);
	r = await ler(s);
	expect(r).toMatchObject({ situacao_calculada: 'C', situacao_gravada: 'A', compra: { numero: orc, origem: 'cotacao', tipo: 'O' } });
	expect((await avisosDe(2)).map((a) => a.h).join(' ')).toMatch(new RegExp(`entrou no orçamento de compra ${orc}`));
	// Pela cotação não há desvincular (o caminho é cancelar/reprovar)
	const d = await chamar('post', '/solicitacoes_compra/vinculo/desvincular', { chave: `P-${s}` });
	expect(d.status).toBe(409);

	// Vincular à mão: candidatas, vincular, bloqueios e desvincular
	const s2 = await solicitar(p9, 4, 2);
	const { codigo: o2 } = await orcamento(p9, 4);
	let v = await chamar('post', '/solicitacoes_compra/vinculo/desvincular', { chave: `P-${s2}` });
	expect(v.status).toBe(200);
	expect((await ler(s2)).situacao_calculada).toBe('W');
	const cand = await chamar('get', `/solicitacoes_compra/vinculo/candidatas?chave=P-${s2}`);
	expect(cand.status).toBe(200);
	expect(cand.body.data.map((k) => k.codigo)).toContain(o2);
	v = await chamar('post', '/solicitacoes_compra/vinculo', { chave: `P-${s2}`, orcamento: orc });
	expect(v.status).toBe(409); // o orçamento da cotação não tem este produto
	v = await chamar('post', '/solicitacoes_compra/vinculo', { chave: `P-${s2}`, orcamento: o2 });
	expect(v.status).toBe(200);
	expect(await vinculos(s2)).toEqual([{ o: o2, g: 'M' }]);
	expect((await ler(s2)).compra).toMatchObject({ numero: o2, origem: 'vinculo' });
	v = await chamar('post', '/solicitacoes_compra/vinculo', { chave: `P-${s2}`, orcamento: o2 });
	expect(v.status).toBe(409);
	expect(v.body.message).toMatch(/já está em compra/);
	// Sem 343.03 (Rafael): 403
	expect((await chamar('post', '/solicitacoes_compra/vinculo/desvincular', { chave: `P-${s2}` }, 3)).status).toBe(403);
});

test('aplicativo: dados iniciais, aguardando e as minhas com 343.02; sem a permissão, 403', async () => {
	const [, , , , , , , , , , p10, p11] = produtos;
	const minha = await solicitar(p10, 2, 5);
	const outra = await solicitar(p11, 2, 2);
	// Marcos (5) só com 343.02
	expect((await chamar('get', '/solicitacoes_compra/padroes', undefined, 5)).status).toBe(200);
	expect((await chamar('get', `/solicitacoes_compra/aguardando?produtos=${p10}`, undefined, 5)).status).toBe(200);
	const lista = await chamar('get', '/solicitacoes_compra/minhas?situacao=todas&limit=100', undefined, 5);
	expect(lista.status).toBe(200);
	expect(lista.body.data.every((l) => Number(l.solicitante) === 5)).toBe(true);
	expect(lista.body.data.map((l) => l.codigo)).toContain(minha);
	expect(lista.body.data[0]).toHaveProperty('situacao_calculada');
	expect((await chamar('get', `/solicitacoes_compra/minhas/P-${minha}`, undefined, 5)).status).toBe(200);
	expect((await chamar('get', `/solicitacoes_compra/minhas/P-${outra}`, undefined, 5)).status).toBe(404);
	// A listagem geral continua exigindo 343.01
	expect((await chamar('get', '/solicitacoes_compra/', undefined, 5)).status).toBe(403);
	// Rafael (3) sem 343: 403 com o caminho das duas funções
	const negado = await chamar('get', '/solicitacoes_compra/minhas', undefined, 3);
	expect(negado.status).toBe(403);
	expect(negado.body.message).toMatch(/Consultar \(343\.01\) ou Nova \(343\.02\)/);
});
