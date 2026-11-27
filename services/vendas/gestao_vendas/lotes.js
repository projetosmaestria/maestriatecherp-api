const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const t = require('./tabelas');
const { hoje } = require('./cadastro_simples');

/*
 * Catálogos - Lotes (TFRM_ConsultaLotesEnvioCatalogo e TFRM_CadastroLotesEnvioCatalogo do desktop): o lote junta um
 * catálogo e a lista de clientes/contatos que vão recebê-lo (principal.catalogos_lote e catalogos_lista_clientes;
 * contatos em publico.cli_cont com RECEBER_CATALOGO = 'S').
 *
 * ctx: { usuario (código), todos (480.07: vê os lotes de todos os usuários) }.
 *
 * Diferenças do desktop (erros corrigidos):
 * - alterar o lote mantém quem já recebeu (o desktop apagava e regravava a lista inteira, perdendo "enviou" e a data);
 * - a lista do lote não fica vazia nem na alteração, e o vendedor é obrigatório;
 * - "Adicionar" não repete contatos já na lista; a lista do lote e a consulta usam os bancos certos (o desktop tinha
 *   o nome de um banco fixo na consulta dos clientes do lote);
 * - excluir o lote apaga também a lista de clientes (não há ligação em cascata no banco: o desktop deixava órfãos);
 * - tudo numa transação.
 */

const DATA = (col) => `IF(${col} IS NULL OR ${col} = '0000-00-00', '', DATE_FORMAT(${col}, '%Y-%m-%d'))`;
const ENVIADO = (col) => `(${col} IS NOT NULL AND ${col} > '1900-01-01')`;

/** Lista dos lotes (sem a 480.07, só os do usuário). */
async function listar(q = {}, ctx) {
	const partes = ['l.ID_LOTE <> 0'];
	const params = {};
	const texto = String(q.texto || '').trim();
	if (texto) {
		params.texto = `%${texto}%`;
		partes.push(/^\d+$/.test(texto) ? '(c.DESCRICAO LIKE :texto OR l.ID_LOTE = :numero)' : 'c.DESCRICAO LIKE :texto');
		if (/^\d+$/.test(texto)) params.numero = Number(texto);
	}
	if (Number(q.catalogo)) { partes.push('l.LIG_ID_CATALOGO = :catalogo'); params.catalogo = Number(q.catalogo); }
	if (q.situacao === 'enviado') partes.push(ENVIADO('l.DATA_ENVIO'));
	if (q.situacao === 'nao_enviado') partes.push(`NOT ${ENVIADO('l.DATA_ENVIO')}`);
	if (/^\d{4}-\d{2}-\d{2}$/.test(q.de || '')) { partes.push('l.DATA_CADASTRO >= :de'); params.de = q.de; }
	if (/^\d{4}-\d{2}-\d{2}$/.test(q.ate || '')) { partes.push('l.DATA_CADASTRO <= :ate'); params.ate = q.ate; }
	if (!ctx.todos) { partes.push('l.ID_USUARIO = :usuario'); params.usuario = ctx.usuario; } else if (Number(q.usuario)) { partes.push('l.ID_USUARIO = :usuario'); params.usuario = Number(q.usuario); }
	const where = partes.join(' AND ');
	const fonte = `FROM ${b.PRI()}.catalogos_lote l LEFT JOIN ${b.PRI()}.catalogos c ON c.ID = l.LIG_ID_CATALOGO`;
	const limite = Number(q.limit) === -1 ? `LIMIT ${t.LIMITES.exportacao}` : `LIMIT ${Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 500)} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`;
	const [[cont], linhas] = await Promise.all([
		b.consultar(`SELECT COUNT(*) total ${fonte} WHERE ${where}`, params),
		b.consultar(`SELECT l.ID_LOTE id, l.LIG_ID_CATALOGO catalogo, TRIM(c.DESCRICAO) catalogo_nome, ${DATA('l.DATA_CADASTRO')} cadastro, ${DATA('l.DATA_ENVIO')} envio,
			l.ID_USUARIO usuario, TRIM(v.NOME) usuario_nome, l.ID_USUARIO_ENVIO usuario_envio, TRIM(ve.NOME) usuario_envio_nome,
			(SELECT COUNT(*) FROM ${b.PRI()}.catalogos_lista_clientes lc WHERE lc.LIG_ID_LOTE = l.ID_LOTE) clientes,
			(SELECT COUNT(*) FROM ${b.PRI()}.catalogos_lista_clientes lc WHERE lc.LIG_ID_LOTE = l.ID_LOTE AND lc.ENVIOU = 'S') enviados
			${fonte} LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = l.ID_USUARIO LEFT JOIN ${b.PUB()}.cad_vend ve ON ve.CODIGO = l.ID_USUARIO_ENVIO
			WHERE ${where} ORDER BY l.ID_LOTE DESC ${limite}`, params),
	]);
	return { total: Number(cont.total) || 0, data: linhas.map(paraTela) };
}

function paraTela(l) {
	const n = (v) => Number(v) || 0;
	return {
		id: n(l.id), catalogo: n(l.catalogo), catalogo_nome: l.catalogo_nome || '', cadastro: l.cadastro || '', envio: l.envio || '', enviado: Boolean(l.envio),
		usuario: n(l.usuario), usuario_nome: l.usuario_nome || '', usuario_envio: n(l.usuario_envio), usuario_envio_nome: l.usuario_envio_nome || '',
		clientes: n(l.clientes), enviados: n(l.enviados),
	};
}

/** O lote (404 quando não existe ou é de outro usuário sem a 480.07). */
async function ler(id, ctx, tr = null, { travar = false } = {}) {
	const [l] = await b.consultar(`SELECT l.ID_LOTE id, l.LIG_ID_CATALOGO catalogo, TRIM(c.DESCRICAO) catalogo_nome, ${DATA('l.DATA_CADASTRO')} cadastro, ${DATA('l.DATA_ENVIO')} envio,
		l.ID_USUARIO usuario, TRIM(v.NOME) usuario_nome, l.ID_USUARIO_ENVIO usuario_envio, TRIM(ve.NOME) usuario_envio_nome, 0 clientes, 0 enviados
		FROM ${b.PRI()}.catalogos_lote l LEFT JOIN ${b.PRI()}.catalogos c ON c.ID = l.LIG_ID_CATALOGO
		LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = l.ID_USUARIO LEFT JOIN ${b.PUB()}.cad_vend ve ON ve.CODIGO = l.ID_USUARIO_ENVIO
		WHERE l.ID_LOTE = :id AND l.ID_LOTE <> 0${travar ? ' FOR UPDATE' : ''}`, { id: Number(id) || 0 }, tr);
	if (!l || (!ctx.todos && Number(l.usuario) !== ctx.usuario)) throw new ErroBaixa(404, 'Lote não encontrado (ou de outro usuário: ver os lotes de todos exige a permissão 480.07).');
	return paraTela(l);
}

/** Clientes/contatos do lote. */
async function itens(id, tr = null) {
	const l = await b.consultar(`SELECT lc.ID linha, lc.LIG_ID_CLIENTE cliente, TRIM(c.NOME) cliente_nome, lc.ID_CONTATO contato, TRIM(cc.NOME) contato_nome, TRIM(cc.EMAIL) email,
		cc.SEQUENCIA sequencia, lc.ENVIOU enviou, ${DATA('lc.DATA_ENVIO')} data_envio
		FROM ${b.PRI()}.catalogos_lista_clientes lc LEFT JOIN ${b.PUB()}.cad_clie c ON c.CODIGO = lc.LIG_ID_CLIENTE
		LEFT JOIN ${b.PUB()}.cli_cont cc ON cc.CODIGO = lc.ID_CONTATO WHERE lc.LIG_ID_LOTE = :id ORDER BY c.NOME, cc.SEQUENCIA`, { id }, tr);
	return l.map((x) => ({
		linha: Number(x.linha), cliente: Number(x.cliente), cliente_nome: x.cliente_nome || '', contato: Number(x.contato) || 0, contato_nome: x.contato_nome || '',
		email: x.email || '', sequencia: Number(x.sequencia) || 0, enviou: x.enviou === 'S', data_envio: x.data_envio || '',
	}));
}

async function detalhe(id, ctx) {
	const l = await ler(id, ctx);
	const lista = await itens(l.id);
	return { ...l, itens: lista, clientes: lista.length, enviados: lista.filter((i) => i.enviou).length };
}

/** Contatos que recebem catálogo (RECEBER_CATALOGO = 'S') de um cliente ou de todos os clientes de um vendedor. */
async function contatos({ cliente, vendedor }, tr = null) {
	const filtro = Number(cliente) ? 'c.CODIGO = :cliente' : 'c.VENDEDOR = :vendedor';
	if (!Number(cliente) && !Number(vendedor)) throw new ErroBaixa(422, 'Informe o cliente ou o vendedor.');
	const l = await b.consultar(`SELECT c.CODIGO cliente, TRIM(c.NOME) cliente_nome, cc.CODIGO contato, TRIM(cc.NOME) contato_nome, TRIM(cc.EMAIL) email, cc.SEQUENCIA sequencia
		FROM ${b.PUB()}.cad_clie c JOIN ${b.PUB()}.cli_cont cc ON cc.CLIENTE = c.CODIGO AND cc.RECEBER_CATALOGO = 'S'
		WHERE ${filtro} ORDER BY c.NOME, cc.SEQUENCIA LIMIT 5000`, { cliente: Number(cliente) || 0, vendedor: Number(vendedor) || 0 }, tr);
	return l.map((x) => ({ cliente: Number(x.cliente), cliente_nome: x.cliente_nome || '', contato: Number(x.contato), contato_nome: x.contato_nome || '', email: x.email || '', sequencia: Number(x.sequencia) || 0 }));
}

const chave = (i) => `${Number(i.cliente)}|${Number(i.contato)}`;

/**
 * Grava o lote: body { catalogo, vendedor, itens: [{ cliente, contato }] }. Mantém o envio dos que ficam, tira os que
 * saíram e inclui os novos (que precisam ser contatos do cliente marcados para receber catálogo).
 */
async function salvar(id, body = {}, ctx) {
	const catalogo = Number(body.catalogo) || 0;
	const vendedor = Number(body.vendedor) || 0;
	const pedidos = [...new Map((Array.isArray(body.itens) ? body.itens : []).filter((i) => Number(i.cliente) > 0).map((i) => [chave(i), { cliente: Number(i.cliente), contato: Number(i.contato) || 0 }])).values()];
	const problemas = [];
	if (!catalogo) problemas.push('Você deve informar um catálogo.');
	if (!vendedor) problemas.push('Informe o vendedor responsável pelo lote.');
	if (!pedidos.length) problemas.push('A lista de clientes está vazia.');
	if (problemas.length) throw new ErroBaixa(422, problemas.join(' '));
	return b.emTransacao(ctx.tr || null, async (tr) => {
		const atual = id ? await ler(id, ctx, tr, { travar: true }) : null;
		const [cat] = await b.consultar(`SELECT ID, ATIVO FROM ${b.PRI()}.catalogos WHERE ID = :c`, { c: catalogo }, tr);
		if (!cat) throw new ErroBaixa(422, `Catálogo ${catalogo} não encontrado.`);
		if (cat.ATIVO === 'N' && (!atual || atual.catalogo !== catalogo)) throw new ErroBaixa(422, `O catálogo ${catalogo} está inativo.`);
		const [ven] = await b.consultar(`SELECT CODIGO FROM ${b.PUB()}.cad_vend WHERE CODIGO = :v`, { v: vendedor }, tr);
		if (!ven) throw new ErroBaixa(422, `Vendedor ${vendedor} não encontrado.`);
		const existentes = atual ? await itens(atual.id, tr) : [];
		const jaTem = new Map(existentes.map((e) => [chave(e), e]));
		const novos = pedidos.filter((p) => !jaTem.has(chave(p)));
		if (novos.length) {
			const validos = await b.consultar(`SELECT cc.CLIENTE cliente, cc.CODIGO contato FROM ${b.PUB()}.cli_cont cc
				WHERE cc.RECEBER_CATALOGO = 'S' AND cc.CODIGO IN (:contatos)`, { contatos: novos.map((n) => n.contato).concat(0) }, tr);
			const ok = new Set(validos.map(chave));
			const ruins = novos.filter((n) => !ok.has(chave(n)));
			if (ruins.length) throw new ErroBaixa(422, `Contato(s) que não são do cliente ou não estão marcados para receber catálogo: ${ruins.map((r) => `cliente ${r.cliente}`).slice(0, 10).join(', ')}.`);
		}
		const sair = existentes.filter((e) => !pedidos.some((p) => chave(p) === chave(e)));
		let codigo = atual ? atual.id : 0;
		if (atual) await b.executar(`UPDATE ${b.PRI()}.catalogos_lote SET LIG_ID_CATALOGO = :catalogo, ID_USUARIO = :vendedor WHERE ID_LOTE = :id`, { catalogo, vendedor, id: codigo }, tr);
		else codigo = await b.inserir(`INSERT INTO ${b.PRI()}.catalogos_lote (LIG_ID_CATALOGO, DATA_CADASTRO, ID_USUARIO) VALUES (:catalogo, :hoje, :vendedor)`, { catalogo, vendedor, hoje: hoje() }, tr);
		if (sair.length) await b.executar(`DELETE FROM ${b.PRI()}.catalogos_lista_clientes WHERE LIG_ID_LOTE = :id AND ID IN (:linhas)`, { id: codigo, linhas: sair.map((s) => s.linha) }, tr);
		for (const n of novos) {
			await b.executar(`INSERT INTO ${b.PRI()}.catalogos_lista_clientes (LIG_ID_LOTE, LIG_ID_CLIENTE, ID_CONTATO) VALUES (:id, :cliente, :contato)`, { id: codigo, ...n }, tr);
		}
		return { id: Number(codigo), antes: atual, entraram: novos.length, sairam: sair.length, total: pedidos.length };
	});
}

/** Exclui o lote com a lista de clientes. */
async function excluir(id, ctx) {
	return b.emTransacao(ctx.tr || null, async (tr) => {
		const l = await ler(id, ctx, tr, { travar: true });
		const lista = await itens(l.id, tr);
		await b.executar(`DELETE FROM ${b.PRI()}.catalogos_lista_clientes WHERE LIG_ID_LOTE = :id`, { id: l.id }, tr);
		await b.executar(`DELETE FROM ${b.PRI()}.catalogos_lote WHERE ID_LOTE = :id`, { id: l.id }, tr);
		return { antes: { ...l, clientes: lista.length, enviados: lista.filter((i) => i.enviou).length } };
	});
}

/** Envios individuais (catálogo mandado a um cliente fora de lote: LIG_ID_LOTE = 0). */
async function individuais(q = {}, ctx) {
	const partes = ['lc.LIG_ID_LOTE = 0'];
	const params = {};
	if (!ctx.todos) { partes.push('lc.ID_USUARIO_INDIV = :usuario'); params.usuario = ctx.usuario; }
	const texto = String(q.texto || '').trim();
	if (texto) { partes.push('(c.NOME LIKE :texto OR cat.DESCRICAO LIKE :texto)'); params.texto = `%${texto}%`; }
	const where = partes.join(' AND ');
	const fonte = `FROM ${b.PRI()}.catalogos_lista_clientes lc LEFT JOIN ${b.PRI()}.catalogos cat ON cat.ID = lc.LIG_ID_CATALOGO_INDIV
		LEFT JOIN ${b.PUB()}.cad_clie c ON c.CODIGO = lc.LIG_ID_CLIENTE LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = lc.ID_USUARIO_INDIV`;
	const [[cont], linhas] = await Promise.all([
		b.consultar(`SELECT COUNT(*) total ${fonte} WHERE ${where}`, params),
		b.consultar(`SELECT lc.LIG_ID_CLIENTE cliente, TRIM(c.NOME) cliente_nome, lc.LIG_ID_CATALOGO_INDIV catalogo, TRIM(cat.DESCRICAO) catalogo_nome,
			${DATA('lc.DATA_ENVIO')} data_envio, lc.ID_USUARIO_INDIV usuario, TRIM(v.NOME) usuario_nome ${fonte} WHERE ${where}
			ORDER BY lc.DATA_ENVIO DESC, c.NOME LIMIT ${Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 500)} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, params),
	]);
	return { total: Number(cont.total) || 0, data: linhas.map((x) => ({ ...x, cliente: Number(x.cliente), catalogo: Number(x.catalogo), usuario: Number(x.usuario) })) };
}

module.exports = { listar, ler, itens, detalhe, contatos, salvar, excluir, individuais, ENVIADO };
