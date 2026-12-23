// PPCP: ordens de produção criadas pela tela nova (PPCP > Ordens de produção > Nova ordem), para os prints da wiki
// (SAX Web: ordens de produção e Gerador de OPs). Tudo fictício; as OPs são gravadas pela API (serviço único
// services/ppcp/ordem_producao.js), com histórico real:
//   - 4 pedidos de venda fictícios com produtos fabricados (marcados em ID_INTERNA OPD-10x):
//       OPD-101 aprovado integral, empresa 1: grade de janela (3, ambiente "Fachada") e porta de abrir (2)
//       OPD-102 aprovado parcial, empresa 2: grade de janela (2)          -> recusa "pedido de outra empresa"
//       OPD-103 orçamento em andamento, empresa 1: grade de janela (1)    -> recusa "situação não permite produção"
//       OPD-104 faturado parcial, empresa 1: grade de janela (5)          -> parte já em outra OP (informativo)
//   - OPs pela API: grade sem pedido (L-2611-A); grade pelo roteiro 2 com o pedido OPD-101 e um componente incluído à
//     mão, depois alterada (quantidade e tempo de uma operação: histórico de alteração) (L-2611-B); porta de abrir pelo
//     roteiro do grupo com o item 2 do OPD-101 (L-2611-C); cópia da primeira por "Duplicar" (L-2611-D); uma pelo
//     Gerador de OPs com o OPD-104; uma com apontamento (quantidade e componentes travados, L-2611-F) e uma encerrada
//     (Editar desabilitado, L-2611-G).
// Rodar depois de dados/ppcp.js e dados/ppcp_roteiro_grupo.js. Sozinho: node demo/dados/ppcp_ordem_producao.js
// (refaz só o que este módulo criou: pedidos OPD-10x e OPs desses pedidos ou dos lotes L-2611-*).
const u = require('./util');

const LOTES = ['L-2611-A', 'L-2611-B', 'L-2611-C', 'L-2611-D', 'L-2611-F', 'L-2611-G'];
const PEDIDOS = [
	{ marca: 'OPD-101', cliente: 2, filial: 1, situacao: 'AI', tipo: '1', itens: [['PCP-GRADE', 3, 'Fachada'], ['PCP-E3', 2, null]] },
	{ marca: 'OPD-102', cliente: 7, filial: 2, situacao: 'AP', tipo: '1', itens: [['PCP-GRADE', 2, null]] },
	{ marca: 'OPD-103', cliente: 4, filial: 1, situacao: 'EA', tipo: '1', itens: [['PCP-GRADE', 1, null]] },
	{ marca: 'OPD-104', cliente: 7, filial: 1, situacao: 'FP', tipo: '1', itens: [['PCP-GRADE', 5, null]] },
];

async function limpar() {
	const T = u.T;
	const pedidos = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE ID_INTERNA LIKE 'OPD-10%'`)).map((l) => l.c);
	const ops = (await u.sql(`SELECT CODIGO c FROM ${T('producao', 'producoes')} WHERE LOTE IN (?)${pedidos.length ? ` OR CODIGO IN (SELECT PRODUCAO FROM ${T('producao', 'ped_prod')} WHERE PEDIDO IN (?))` : ''}`,
		pedidos.length ? [LOTES, pedidos] : [LOTES])).map((l) => l.c);
	if (ops.length) {
		// MySQL 5.6: DELETE com apelido exige banco selecionado; a subconsulta evita o apelido
		await u.sql(`DELETE FROM ${T('producao', 'apontamento_detalhe')} WHERE LIG_ID_OPERACAO IN (SELECT COD_BARRAS FROM ${T('producao', 'apontamento')} WHERE PRODUCAO IN (?))`, [ops]);
		await u.sql(`DELETE FROM ${T('publico', 'fotos_producao')} WHERE PRODUCAO IN (?)`, [ops]);
		for (const t of ['ajuste_empenho', 'ped_prod', 'operacao_producao', 'apontamento', 'carac_prod']) await u.sql(`DELETE FROM ${T('producao', t)} WHERE PRODUCAO IN (?)`, [ops]);
		await u.sql(`DELETE FROM ${T('producao', 'producoes')} WHERE CODIGO IN (?)`, [ops]);
		await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'producoes' AND REGISTRO_ID IN (?)`, [ops.map(String)]).catch(() => {});
	}
	if (pedidos.length) {
		await u.sql(`DELETE FROM ${T('principal', 'pro_orca')} WHERE ORCAMENTO IN (?)`, [pedidos]);
		await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (?)`, [pedidos]);
	}
}

/** Pedido fictício: cópia do cabeçalho de um pedido de venda do demo com cliente, empresa e situação trocados. */
async function criarPedido(modelo, p, produtos, ambiente, contato) {
	const T = u.T;
	const cols = (await u.sql(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'cad_orca' AND EXTRA NOT LIKE '%auto_increment%'`, [`${process.env.DEMO_PREFIX || 'demo'}_principal`])).map((l) => l.c);
	const troca = { CLIENTE: '?', FILIAL: '?', SITUACAO: '?', TIPO: '?', ID_INTERNA: '?', DATA_PEDIDO: 'CURDATE() - INTERVAL 3 DAY', DATA_CADASTRO: 'CURDATE() - INTERVAL 3 DAY', PREVISAO_ENTREGA: 'CURDATE() + INTERVAL 20 DAY' };
	const valores = [];
	const select = cols.map((c) => {
		if (!(c in troca)) return `\`${c}\``;
		if (troca[c] === '?') valores.push({ CLIENTE: p.cliente, FILIAL: p.filial, SITUACAO: p.situacao, TIPO: p.tipo, ID_INTERNA: p.marca }[c]);
		return troca[c];
	});
	valores.push(modelo);
	const r = await u.sql(`INSERT INTO ${T('principal', 'cad_orca')} (${cols.map((c) => `\`${c}\``).join(',')}) SELECT ${select.join(',')} FROM ${T('principal', 'cad_orca')} WHERE CODIGO = ?`, valores);
	const pedido = r.insertId;
	const [item] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'pro_orca')} WHERE ORCAMENTO = ? ORDER BY SEQUENCIA LIMIT 1`, [modelo]);
	const colsItem = (await u.sql(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'pro_orca' AND EXTRA NOT LIKE '%auto_increment%'`, [`${process.env.DEMO_PREFIX || 'demo'}_principal`])).map((l) => l.c);
	let seq = 0;
	for (const [ref, qtd, amb] of p.itens) {
		seq += 1;
		const subs = { ORCAMENTO: pedido, SEQUENCIA: seq, PRODUTO: produtos[ref], QUANTIDADE: qtd, AMBIENTE: amb ? ambiente : 0, CONTATO_ID: amb ? contato : null, QTDE_FATURADA: 0, QTDE_SEPARADA: 0, QTDE_MOV: 0 };
		const vals = [];
		const sel = colsItem.map((c) => { if (c in subs) { vals.push(subs[c]); return '?'; } return `\`${c}\``; });
		vals.push(item.c);
		await u.sql(`INSERT INTO ${T('principal', 'pro_orca')} (${colsItem.map((c) => `\`${c}\``).join(',')}) SELECT ${sel.join(',')} FROM ${T('principal', 'pro_orca')} WHERE CODIGO = ?`, vals);
	}
	// O item e o cabeçalho copiados traziam o total do pedido modelo: total do item = quantidade × unitário e o do
	// pedido = soma dos itens
	await u.sql(`UPDATE ${T('principal', 'pro_orca')} SET DESCONTO = 0, TOTAL_LIQ = ROUND(QUANTIDADE * UNITARIO, 2) WHERE ORCAMENTO = ?`, [pedido]);
	await u.sql(`UPDATE ${T('principal', 'cad_orca')} c
		JOIN (SELECT ORCAMENTO, SUM(TOTAL_LIQ) t FROM ${T('principal', 'pro_orca')} WHERE ORCAMENTO = ? GROUP BY ORCAMENTO) i ON i.ORCAMENTO = c.CODIGO
		SET c.TOTAL_PRODUTOS = i.t, c.VAL_PROD_MANIP = i.t, c.DESC_PROD = 0, c.TOTAL_SERVICOS = 0, c.DESC_SERV = 0, c.VALOR_FRETE = 0, c.TOTAL_GERAL = i.t`, [pedido]);
	return pedido;
}

async function gerar(ctx) {
	const T = u.T;
	await u.prepararApi();
	await limpar();
	const produtos = Object.fromEntries((await u.sql(`SELECT NUM_ORIGINAL ref, CODIGO id FROM ${T('publico', 'cad_prod')} WHERE NUM_ORIGINAL IN ('PCP-E3')
		UNION SELECT 'PCP-GRADE', CODIGO FROM ${T('publico', 'cad_prod')} WHERE DESCRICAO LIKE 'Grade de proteção para janela%'`)).map((l) => [l.ref, Number(l.id)]));
	if (!produtos['PCP-GRADE'] || !produtos['PCP-E3']) {
		if (ctx) ctx.avisos.push('Ordens de produção (tela nova): rode antes dados/ppcp.js e dados/ppcp_roteiro_grupo.js (etapa ignorada).');
		return { ignorado: true };
	}
	const [modelo] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE TIPO = '1' AND SITUACAO = 'AI' AND ID_INTERNA NOT LIKE 'OPD-10%' ORDER BY CODIGO LIMIT 1`);
	// Ambiente fictício do item (o cadastro de ambientes do demo começa vazio)
	let [amb] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'ambientes')} WHERE DESCRICAO = 'Fachada' LIMIT 1`);
	if (!amb) amb = { c: await u.inserir('publico', 'ambientes', [{ DESCRICAO: 'Fachada' }]) };
	const [contato] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cli_cont')} WHERE CLIENTE = 2 ORDER BY CODIGO LIMIT 1`);
	const grade = produtos['PCP-GRADE'];
	const porta = produtos['PCP-E3'];
	const ped = {};
	for (const p of PEDIDOS) ped[p.marca] = await criarPedido(modelo.c, p, produtos, amb.c, contato ? contato.c : null);

	const [roteiro2] = await u.sql(`SELECT CODIGO c FROM ${T('producao', 'operacoes')} WHERE COD_PRODUTO = ? AND ROTEIRO = 2`, [grade]);
	// Componente incluído à mão: um produto ativo que não está na estrutura da grade (de preferência um parafuso)
	const [bucha] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE COALESCE(ATIVO, 'S') <> 'N' AND CODIGO <> ?
		AND CODIGO NOT IN (SELECT SUBPRODUTO FROM ${T('publico', 'com_prod')} WHERE PRODUTO = ?) ORDER BY DESCRICAO LIKE 'Parafuso%' DESC, CODIGO LIMIT 1`, [grade, grade]);
	const dia = (n, h) => `${u.dia(n)} ${h}`;
	const criar = (corpo) => u.api('POST', '/ordens_producao', corpo);

	// A) sem pedido, roteiro padrão do produto
	const a = await criar({ produto: grade, quantidade: 2, inicio: dia(1, '08:00'), lote: 'L-2611-A', observacoes: 'Reposição do estoque da loja.' });
	// B) roteiro 2 escolhido, pedido OPD-101 (item 1) e um componente incluído à mão; depois alterada
	const prep = await u.api('GET', `/ordens_producao/preparar?produto=${grade}&quantidade=3&roteiro_id=${roteiro2 ? roteiro2.c : ''}`);
	const compsB = prep.componentes.map((c) => ({ produto: c.produto, quantidade: c.quantidade, setor: c.setor }));
	if (bucha) compsB.push({ produto: bucha.c, quantidade: 1, setor: 2 });
	const b = await criar({
		produto: grade, quantidade: 3, roteiro_id: roteiro2 ? roteiro2.c : undefined, inicio: dia(2, '07:30'), lote: 'L-2611-B', urgente: 'S',
		observacoes: 'Grades da fachada da obra Ipê Amarelo.', componentes: compsB, pedidos: [{ pedido: ped['OPD-101'], item: 1, quantidade: 3 }],
	});
	const edB = await u.api('GET', `/ordens_producao/${b.codigo}/edicao`);
	await u.api('PUT', `/ordens_producao/${b.codigo}`, {
		quantidade: 4, componentes: edB.componentes.map((c) => ({ produto: c.produto, quantidade: Math.round(c.quantidade / 3 * 4 * 1e5) / 1e5, setor: c.setor })),
		operacoes: edB.operacoes.map((o, i) => ({ id: o.id, etapa: o.etapa, tempo: i === 0 ? '00:45:00' : o.tempo, setup: o.setup, recurso: o.recurso, celula: o.celula, ferramenta: o.ferramenta, ferramenta_tipo: o.ferramenta_tipo })),
	});
	// C) roteiro do grupo (Esquadrias metálicas) com o item 2 do OPD-101
	const c = await criar({ produto: porta, quantidade: 2, inicio: dia(3, '08:00'), lote: 'L-2611-C', pedidos: [{ pedido: ped['OPD-101'], item: 2, quantidade: 2 }] });
	// D) Duplicar a A (sem pedidos, datas novas)
	const edA = await u.api('GET', `/ordens_producao/${a.codigo}/edicao`);
	const d = await criar({
		produto: grade, quantidade: edA.quantidade, inicio: dia(4, '08:00'), lote: 'L-2611-D', observacoes: edA.observacoes, duplicada_de: a.codigo,
		componentes: edA.componentes.map((x) => ({ produto: x.produto, quantidade: x.quantidade, setor: x.setor })),
		operacoes: edA.operacoes.map((o) => ({ etapa: o.etapa, tempo: o.tempo, setup: o.setup, recurso: o.recurso, celula: o.celula, ferramenta: o.ferramenta, ferramenta_tipo: o.ferramenta_tipo })),
	});
	// E) pelo Gerador de OPs, com o pedido OPD-104 (item 1, parte da quantidade)
	const [itemE] = await u.sql(`SELECT CODIGO c, SEQUENCIA s FROM ${T('principal', 'pro_orca')} WHERE ORCAMENTO = ? ORDER BY SEQUENCIA LIMIT 1`, [ped['OPD-104']]);
	const e = (await u.api('POST', '/prod_engenharia/gerar_op', { pedidoId: ped['OPD-104'], produtos: [{ produtoId: grade, itemId: itemE.c, sequencia: itemE.s, quantidade: 2 }] })).data[0];
	// F) com apontamento na primeira operação (a quantidade e os componentes não mudam mais)
	const f = await criar({ produto: grade, quantidade: 1, inicio: dia(-1, '08:00'), lote: 'L-2611-F' });
	const [opF] = await u.sql(`SELECT a.COD_BARRAS cb, a.ID_REGISTRO id, a.OPERACAO_PRODUCAO_ID op FROM ${T('producao', 'apontamento')} a WHERE a.PRODUCAO = ? ORDER BY a.PRIORIDADE LIMIT 1`, [f.codigo]);
	await u.inserir('producao', 'apontamento_detalhe', [{ LIG_ID_OPERACAO: opF.cb, DATA_INICIO: u.dia(-1), HORA_INICIO: '08:00:00', DATA_FIM: u.dia(-1), HORA_FIM: '08:40:00', PRODUZIDO: 1, PERDIDO: 0, DATA_CADASTRO: u.dia(-1), PRODUCAO: f.codigo }]);
	await u.sql(`UPDATE ${T('producao', 'apontamento')} SET SITUACAO = 'FINALIZADO' WHERE ID_REGISTRO = ?`, [opF.id]);
	await u.sql(`UPDATE ${T('producao', 'operacao_producao')} SET SITUACAO = 'FINALIZADA' WHERE Id = ?`, [opF.op]);
	// G) encerrada (Editar desabilitado)
	const g = await criar({ produto: grade, quantidade: 1, inicio: dia(-5, '08:00'), lote: 'L-2611-G' });
	await u.sql(`UPDATE ${T('producao', 'producoes')} SET SITUACAO = 'E', TERMINO = DATE_ADD(INICIO, INTERVAL 1 DAY) WHERE CODIGO = ?`, [g.codigo]);

	const resumo = { pedidos: ped, ops: { a: a.codigo, b: b.codigo, c: c.codigo, d: d.codigo, gerador: e.producaoId, apontada: f.codigo, encerrada: g.codigo } };
	if (ctx && ctx.contagem) ctx.contagem['OPs da tela nova'] = '4 pedidos fictícios, 7 OPs (tela, duplicar, gerador, apontada, encerrada)';
	return resumo;
}

module.exports = { gerar, criarPedido };

if (require.main === module) {
	gerar().then((r) => console.log('Ordens de produção (tela nova):', JSON.stringify(r))).then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
