const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const { mensagem } = require('../../middlewares/permissao_ppcp');
const { consultar, executar, texto, inteiro, agora } = require('../../services/ppcp/retrabalho');

/*
 * PPCP > Retrabalhos > Classificações (tabela principal.retrabalho_classificacao; decisão 11): mesma permissão dos
 * retrabalhos para gravar (1048.02 Novo, .03 Alterar, .04 Excluir); a consulta é liberada a qualquer usuário logado
 * (modais e filtros de outras telas). Nome único sem diferenciar maiúsculas/acentos (422); em uso não exclui (409 → inativar).
 *   GET /retrabalho_classificacao?texto=&ativo=S|N   GET /:id   POST /   PUT /:id   DELETE /:id
 */

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const LOG = { tabela: 'retrabalho_classificacao', entidade: 'Classificação de retrabalho', rotulos: { nome: 'Nome', ativo: 'Ativa' } };
const MAX_NOME = 60;

const negar = (res, codigo) => res.status(403).json({ success: false, message: mensagem(codigo), permissao: codigo });
const exigir = async (req, res, codigo) => { if (await helper.verificarPermissao(codigo, req.userId)) return true; negar(res, codigo); return false; };
const paraLog = (k) => (k ? { nome: k.nome, ativo: k.ativo === 'N' ? 'Não' : 'Sim' } : null);

function falha(res, erro, contexto) {
	console.error(`Classificações de retrabalho (${contexto}):`, erro);
	return res.status(500).json({ success: false, message: `Não foi possível ${contexto} agora. Tente novamente.` });
}

async function ler(codigo) {
	const [k] = await consultar(`SELECT k.CODIGO codigo, k.NOME nome, k.ATIVO ativo,
		(SELECT COUNT(*) FROM ${PRI()}.retrabalho r WHERE r.CLASSIFICACAO = k.CODIGO) usos
		FROM ${PRI()}.retrabalho_classificacao k WHERE k.CODIGO = :codigo`, { codigo });
	return k ? { ...k, codigo: Number(k.codigo), usos: Number(k.usos) || 0 } : null;
}

/** Nome válido e único (sem diferenciar maiúsculas e acentos: a tabela é utf8mb4_general_ci). */
async function validar(corpo, atual) {
	const erros = [];
	const nome = texto(corpo.nome !== undefined ? corpo.nome : (atual ? atual.nome : '')).replace(/\s+/g, ' ');
	if (!nome) erros.push('Informe o nome da classificação.');
	else if (nome.length > MAX_NOME) erros.push(`O nome aceita até ${MAX_NOME} caracteres.`);
	else {
		const [u] = await consultar(`SELECT CODIGO c, NOME n FROM ${PRI()}.retrabalho_classificacao WHERE NOME = :nome AND CODIGO <> :codigo`, { nome, codigo: atual ? atual.codigo : 0 });
		if (u) erros.push(`Já existe a classificação "${u.n}" (código ${u.c}).`);
	}
	const ativoBruto = corpo.ativo !== undefined ? corpo.ativo : (atual ? atual.ativo : 'S');
	const ativo = ativoBruto === false || String(ativoBruto).toUpperCase() === 'N' ? 'N' : 'S';
	return { erros, nome, ativo };
}

module.exports.listar = async function (req, res) {
	try {
		const where = ['1 = 1'];
		const repl = {};
		const t = texto(req.query.texto || req.query.busca).slice(0, 60);
		if (t) { repl.t = `%${t.replace(/[\\%_]/g, (c) => '\\' + c)}%`; where.push('k.NOME LIKE :t'); }
		const ativo = String(req.query.ativo || '').toUpperCase();
		if (ativo === 'S' || ativo === 'N') { repl.ativo = ativo; where.push('k.ATIVO = :ativo'); }
		const linhas = await consultar(`SELECT k.CODIGO codigo, k.NOME nome, k.ATIVO ativo,
			(SELECT COUNT(*) FROM ${PRI()}.retrabalho r WHERE r.CLASSIFICACAO = k.CODIGO) usos
			FROM ${PRI()}.retrabalho_classificacao k WHERE ${where.join(' AND ')} ORDER BY k.NOME`, repl);
		const data = linhas.map((k) => ({ ...k, codigo: Number(k.codigo), usos: Number(k.usos) || 0 }));
		res.json({ total: data.length, data });
	} catch (erro) { falha(res, erro, 'consultar as classificações'); }
};

module.exports.ler = async function (req, res) {
	try {
		const k = await ler(inteiro(helper.verificarDecodificarPk(req.params.id)));
		if (!k) return res.status(404).json({ success: false, message: 'Classificação não encontrada.' });
		res.json(k);
	} catch (erro) { falha(res, erro, 'carregar a classificação'); }
};

module.exports.criar = async function (req, res) {
	if (!(await exigir(req, res, '1048.02'))) return;
	try {
		const { erros, nome, ativo } = await validar(req.body || {}, null);
		if (erros.length) return res.status(422).json({ success: false, message: erros.join(' '), erros });
		const [codigo] = await db.query(`INSERT INTO ${PRI()}.retrabalho_classificacao (NOME, ATIVO, CRIADO_POR, CRIADO_EM) VALUES (:nome, :ativo, :usuario, :agora)`,
			{ replacements: { nome, ativo, usuario: Number(req.userId) || 0, agora: agora() }, type: QueryTypes.INSERT });
		const k = await ler(Number(codigo));
		await auditoria.registrar(req, { ...LOG, registroId: k.codigo, acao: 'I', depois: paraLog(k), descricao: k.nome });
		res.status(201).json({ success: true, codigo: k.codigo, message: `Classificação ${k.nome} cadastrada.`, classificacao: k });
	} catch (erro) { falha(res, erro, 'cadastrar a classificação'); }
};

module.exports.alterar = async function (req, res) {
	if (!(await exigir(req, res, '1048.03'))) return;
	try {
		const antes = await ler(inteiro(helper.verificarDecodificarPk(req.params.id)));
		if (!antes) return res.status(404).json({ success: false, message: 'Classificação não encontrada.' });
		const { erros, nome, ativo } = await validar(req.body || {}, antes);
		if (erros.length) return res.status(422).json({ success: false, message: erros.join(' '), erros });
		await executar(`UPDATE ${PRI()}.retrabalho_classificacao SET NOME = :nome, ATIVO = :ativo, ALTERADO_POR = :usuario, ALTERADO_EM = :agora WHERE CODIGO = :codigo`,
			{ nome, ativo, usuario: Number(req.userId) || 0, agora: agora(), codigo: antes.codigo });
		const depois = await ler(antes.codigo);
		await auditoria.registrar(req, { ...LOG, registroId: antes.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.nome });
		res.json({ success: true, codigo: antes.codigo, message: `Classificação ${depois.nome} alterada.`, classificacao: depois });
	} catch (erro) { falha(res, erro, 'alterar a classificação'); }
};

/** DELETE /retrabalho_classificacao/:id — 409 se algum retrabalho usa (o caminho é inativar). */
module.exports.excluir = async function (req, res) {
	if (!(await exigir(req, res, '1048.04'))) return;
	try {
		const k = await ler(inteiro(helper.verificarDecodificarPk(req.params.id)));
		if (!k) return res.status(404).json({ success: false, message: 'Classificação não encontrada.' });
		if (k.usos) {
			return res.status(409).json({ success: false, message: `A classificação ${k.nome} está em ${k.usos} retrabalho(s) e não pode ser excluída. Inative-a para ela não aparecer nos registros novos.`, usos: k.usos });
		}
		await executar(`DELETE FROM ${PRI()}.retrabalho_classificacao WHERE CODIGO = :codigo`, { codigo: k.codigo });
		await auditoria.registrar(req, { ...LOG, registroId: k.codigo, acao: 'E', antes: paraLog(k), descricao: k.nome });
		res.json({ success: true, message: `Classificação ${k.nome} excluída.` });
	} catch (erro) {
		if (erro && (erro.original || erro).errno === 1451) return res.status(409).json({ success: false, message: 'A classificação está em uso e não pode ser excluída. Inative-a.' });
		falha(res, erro, 'excluir a classificação');
	}
};
