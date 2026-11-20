const banco = require('../../services/enderecamento/banco');
const comum = require('../../services/enderecamento/comum');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const { permitido } = require('../../middlewares/permissao_enderecamento');

/*
 * Reposição do produto no endereço (principal.vinculo_prod_ender_requisicao). Decisão 12 de docs/enderecamento/decisoes.md:
 * só um aviso para o repositor (não gera transferência); um pedido pendente por produto e endereço; grava quem pediu
 * e quem finalizou. O produto precisa estar no endereço e o endereço ativo. Permissão 1039.07 (Reposição) para pedir
 * e finalizar; a consulta não confere (aplicativo). Respostas com `erro` (o aplicativo mostra body['erro']).
 */

const PERMISSAO = { reposicao: '1039.07' };
const LOG = { tabela: 'vinculo_prod_ender_requisicao', entidade: 'Reposição do endereço', rotulos: { endereco: 'Endereço', produto: 'Produto', situacao: 'Situação', finalizado_por: 'Finalizada por' } };

const PRI = () => banco.PRI();
const PUB = () => banco.PUB();
const SELECT = () => `SELECT r.id, r.enderecamento_id, r.produto_id, r.situacao, r.data_requisicao, r.data_finalizacao, r.usuario_pedido_id, r.usuario_finalizacao_id,
	TRIM(up.APELIDO) usuario_pedido, TRIM(uf.APELIDO) usuario_finalizacao, p.DESCRICAO produto_descricao,
	e.nome endereco_nome, e.ativo endereco_ativo, e.id_filial, e.id_area, e.id_setor, a.descricao area_descricao, st.descricao setor_descricao
	FROM ${PRI()}.vinculo_prod_ender_requisicao r
	JOIN ${PRI()}.enderecamento e ON e.codigo = r.enderecamento_id
	LEFT JOIN ${PRI()}.enderecamento_area a ON a.codigo = e.id_area
	LEFT JOIN ${PRI()}.enderecamento_setor st ON st.codigo = e.id_setor
	LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = r.produto_id
	LEFT JOIN ${PUB()}.cad_vend up ON up.CODIGO = r.usuario_pedido_id
	LEFT JOIN ${PUB()}.cad_vend uf ON uf.CODIGO = r.usuario_finalizacao_id`;

function formatar(l) {
	return {
		id: Number(l.id), enderecamento_id: Number(l.enderecamento_id), produto_id: l.produto_id === null ? null : Number(l.produto_id),
		situacao: l.situacao, data_requisicao: l.data_requisicao, data_finalizacao: l.data_finalizacao,
		usuario_pedido_id: l.usuario_pedido_id === null ? null : Number(l.usuario_pedido_id), usuario_pedido: l.usuario_pedido || '',
		usuario_finalizacao_id: l.usuario_finalizacao_id === null ? null : Number(l.usuario_finalizacao_id), usuario_finalizacao: l.usuario_finalizacao || '',
		// Formato de sempre (objetos), lido pelo aplicativo
		enderecamento: {
			codigo: Number(l.enderecamento_id), nome: l.endereco_nome, ativo: Number(l.endereco_ativo) === 1, id_filial: l.id_filial === null ? null : Number(l.id_filial),
			id_area: l.id_area === null ? null : Number(l.id_area), id_setor: l.id_setor === null ? null : Number(l.id_setor),
			area_descricao: l.area_descricao || '', setor_descricao: l.setor_descricao || '',
		},
		produto: l.produto_id ? { codigo: Number(l.produto_id), descricao: l.produto_descricao || '' } : null,
	};
}

async function ler(id, transaction) {
	const [l] = await banco.consultar(`${SELECT()} WHERE r.id = :id`, { id }, transaction);
	return l ? formatar(l) : null;
}

const paraLog = (r) => ({
	endereco: `${r.enderecamento_id} - ${r.enderecamento.nome || ''}`, produto: r.produto ? `${r.produto_id} - ${String(r.produto.descricao).trim()}` : String(r.produto_id || ''),
	situacao: r.situacao === 'F' ? 'Finalizada' : 'Pendente', finalizado_por: r.usuario_finalizacao || '',
});

/** GET /vinculo_prod_ender_requisicao?situacao=P|F|todas&enderecamento_id=&produto_id=&texto= — { data, total } */
module.exports.index = async function (req, res) {
	try {
		const q = req.query || {};
		const where = ['1 = 1'];
		const repl = {};
		const situacao = String(q.situacao === undefined ? 'P' : q.situacao).toUpperCase().replace(/\s/g, '');
		if (situacao === 'P' || situacao === 'F') { where.push('r.situacao = :situacao'); repl.situacao = situacao; }
		else if (!['', 'ALL', 'T', 'TODAS', 'TODOS', 'P,F', 'F,P'].includes(situacao)) { where.push('r.situacao = :situacao'); repl.situacao = 'P'; }
		const endereco = comum.codigo(q.enderecamento_id);
		if (endereco > 0) { where.push('r.enderecamento_id = :endereco'); repl.endereco = endereco; }
		const produto = comum.codigo(q.produto_id);
		if (produto > 0) { where.push('r.produto_id = :produto'); repl.produto = produto; }
		const texto = String(q.texto || '').trim();
		if (texto) { where.push('(e.nome LIKE :texto OR p.DESCRICAO LIKE :texto)'); repl.texto = comum.like(texto); }
		const condicao = `${where.join(' AND ')}${await filiais.condicao(req, 'e.id_filial')}`;
		const [{ total }] = await banco.consultar(`SELECT COUNT(*) total FROM ${PRI()}.vinculo_prod_ender_requisicao r JOIN ${PRI()}.enderecamento e ON e.codigo = r.enderecamento_id
			LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = r.produto_id WHERE ${condicao}`, repl);
		const linhas = await banco.consultar(`${SELECT()} WHERE ${condicao} ORDER BY r.id DESC${comum.paginacao(q)}`, repl);
		res.json({ total: Number(total), data: linhas.map(formatar) });
	} catch (erro) {
		comum.falha(res, erro, 'listar os pedidos de reposição');
	}
};

/** POST /vinculo_prod_ender_requisicao (1039.07) — { enderecamento_id, produto_id } */
module.exports.create = async function (req, res) {
	if (!(await permitido(req, res, PERMISSAO.reposicao))) return;
	try {
		const body = req.body || {};
		const enderecoId = comum.codigo(body.enderecamento_id);
		const produtoId = comum.codigo(body.produto_id);
		const problemas = [];
		if (!(enderecoId > 0)) problemas.push('Informe o endereço');
		if (!(produtoId > 0)) problemas.push('Informe o produto');
		if (problemas.length) return comum.invalido(res, problemas);
		const [e] = await banco.consultar(`SELECT codigo, nome, ativo, id_filial FROM ${PRI()}.enderecamento WHERE codigo = :e`, { e: enderecoId });
		if (!e || !(await filiais.liberada(req, e.id_filial))) return comum.naoEncontrado(res, 'Endereço não encontrado.');
		if (Number(e.ativo) !== 1) problemas.push(`O endereço ${e.nome} está inativo`);
		const [v] = await banco.consultar(`SELECT codigo FROM ${PRI()}.vinculo_prod_enderecamento WHERE enderecamento_id = :e AND produto_id = :p LIMIT 1`, { e: enderecoId, p: produtoId });
		if (!v) problemas.push(`O produto ${produtoId} não está no endereço ${e.nome}`);
		if (problemas.length) return comum.invalido(res, problemas);

		let id = null;
		let jaPendente = null;
		await banco.transacao(async (t) => {
			// Trava o endereço: dois pedidos ao mesmo tempo não criam dois pendentes
			await banco.consultar(`SELECT codigo FROM ${PRI()}.enderecamento WHERE codigo = :e FOR UPDATE`, { e: enderecoId }, t);
			[jaPendente] = await banco.consultar(`SELECT id FROM ${PRI()}.vinculo_prod_ender_requisicao WHERE enderecamento_id = :e AND produto_id = :p AND situacao = 'P' LIMIT 1`,
				{ e: enderecoId, p: produtoId }, t);
			if (jaPendente) return;
			id = await banco.inserir(`INSERT INTO ${PRI()}.vinculo_prod_ender_requisicao (enderecamento_id, produto_id, data_requisicao, situacao, usuario_pedido_id)
				VALUES (:e, :p, NOW(), 'P', :u)`, { e: enderecoId, p: produtoId, u: Number(req.userId) || null }, t);
		});
		if (jaPendente) return comum.erro(res, 409, `Este produto já tem um pedido de reposição pendente no endereço ${e.nome} (pedido ${jaPendente.id}).`, { pendente: Number(jaPendente.id) });
		const r = await ler(id);
		await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'I', depois: paraLog(r), descricao: `${r.enderecamento.nome} / produto ${produtoId}` });
		res.json({ success: true, ...r, data: r });
	} catch (erro) {
		comum.falha(res, erro, 'pedir a reposição');
	}
};

/** PUT /vinculo_prod_ender_requisicao/:id/finalizar (1039.07) */
module.exports.finish = async function (req, res) {
	if (!(await permitido(req, res, PERMISSAO.reposicao))) return;
	try {
		const id = comum.codigo(req.params.id);
		const antes = id > 0 ? await ler(id) : null;
		if (!antes || !(await filiais.liberada(req, antes.enderecamento.id_filial))) return comum.naoEncontrado(res, 'Pedido de reposição não encontrado.');
		if (antes.situacao === 'F') return comum.erro(res, 409, `O pedido de reposição ${id} já foi finalizado${antes.usuario_finalizacao ? ` por ${antes.usuario_finalizacao}` : ''}.`);
		await banco.executar(`UPDATE ${PRI()}.vinculo_prod_ender_requisicao SET situacao = 'F', usuario_finalizacao_id = :u, data_finalizacao = NOW() WHERE id = :id AND situacao = 'P'`,
			{ id, u: Number(req.userId) || null });
		const depois = await ler(id);
		await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: `${depois.enderecamento.nome} / produto ${depois.produto_id}` });
		res.json({ success: true, data: depois });
	} catch (erro) {
		comum.falha(res, erro, 'finalizar a reposição');
	}
};

module.exports._interno = { PERMISSAO, formatar };
