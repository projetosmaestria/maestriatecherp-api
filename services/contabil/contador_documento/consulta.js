const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const filiais = require('../../../utils/filiais_usuario');
const helper = require('../../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../../utils/filtro_avancado');
const competenciaFiltros = require('../../../controllers/contabil/competencia_filtros');
const regras = require('./regras');

/*
 * Documentos com o contador: consultas. Sem a 1077.06, os documentos de folha não entram em nenhuma lista, contagem ou
 * exportação, e abrir um deles responde 403.
 */

const { ErroDocumento, texto } = regras;
const PERMISSAO_FOLHA = '1077.06';
const filtros = () => require('../../../controllers/contabil/contador_documento_filtros');
const PRI = () => bancoEmpresa.banco('principal');
const n = (v) => Number(v) || 0;
const curinga = (t) => `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const semTabela = (e) => /doesn't exist|ER_NO_SUCH_TABLE|Unknown column/i.test(e.message);
const QUANDO = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d %H:%i')`;
const veFolha = async (req) => !!(await helper.verificarPermissao(PERMISSAO_FOLHA, req.userId));
const semFolha = () => new ErroDocumento(403, 'Você não tem permissão para os documentos de folha de pagamento.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Sped Fiscal/Pis e Cofins &gt; Pendências e documentos (1077) &gt; Marcar Documentos de folha (1077.06)</small>', { permissao: PERMISSAO_FOLHA });

const SELECT = () => `d.ID codigo, d.FILIAL filial, ${filtros().SQL.EMPRESA} empresa, d.CATEGORIA categoria, d.TITULO titulo, DATE_FORMAT(d.COMPETENCIA, '%Y-%m') mes, DATE_FORMAT(d.VALIDADE, '%Y-%m-%d') validade,
	d.OBSERVACAO observacao, d.LADO lado, d.ID_USUARIO usuario, TRIM(u.NOME) enviado_por, ${QUANDO('d.DATA_INCLUSAO')} enviado_em, ${filtros().SQL.QTD_ARQUIVOS()} arquivos`;
const FROM = () => `FROM ${PRI()}.contador_documento d ${filtros().SQL.JUNCOES()}`;

const ORDEM = () => {
	const S = filtros().SQL;
	return { titulo: 'd.TITULO', empresa: S.EMPRESA, categoria: S.CATEGORIA, lado: 'd.LADO', enviado_por: 'u.NOME', envio: 'd.DATA_INCLUSAO', arquivos: S.QTD_ARQUIVOS(), codigo: 'd.ID' };
};
const COM_NULO = { mes: 'd.COMPETENCIA', validade: 'd.VALIDADE' }; // sem data sempre no fim
const PADRAO = 'd.DATA_INCLUSAO DESC, d.ID DESC';
function ordenacao(pedida) {
	try {
		const [o] = JSON.parse(pedida || '[]');
		const direcao = String(o && o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		const tem = (mapa) => o && Object.prototype.hasOwnProperty.call(mapa, o.campo);
		if (tem(COM_NULO)) return `(${COM_NULO[o.campo]} IS NULL), ${COM_NULO[o.campo]} ${direcao}, ${PADRAO}`;
		const colunas = ORDEM();
		if (tem(colunas)) return `${colunas[o.campo]} ${direcao}, ${PADRAO}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return PADRAO;
}
const pagina = (q) => { const l = q.limit === undefined ? 50 : parseInt(q.limit, 10); return l > 0 ? ` LIMIT ${Math.min(l, 1000)} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : ''; };

function formatar(req, l, hoje = regras.hojeSP()) {
	const meu = regras.ladoDe(req) === l.lado;
	const faltam = regras.dias(l.validade, hoje);
	const situacao = regras.situacaoValidade(faltam);
	return {
		codigo: n(l.codigo), filial: n(l.filial), empresa: l.empresa || '', categoria: l.categoria, categoria_nome: regras.CATEGORIAS[l.categoria] || l.categoria, titulo: l.titulo, mes: l.mes || null,
		validade: l.validade || null, faltam, situacao, situacao_nome: regras.VALIDADES[situacao], observacao: l.observacao || '', lado: l.lado, lado_nome: regras.LADOS[l.lado],
		enviado_por: l.enviado_por || '', enviado_em: l.enviado_em, arquivos: n(l.arquivos),
		meu_envio: meu, pode: { alterar: meu, excluir: meu }, // só o lado que enviou; a permissão é conferida à parte
	};
}

async function listar(req, q = {}) {
	const f = filtros();
	const folha = await veFolha(req);
	const where = [`1 = 1${await filiais.condicao(req, 'd.FILIAL')}`];
	const hoje = regras.hojeSP();
	const repl = {};
	if (!folha) where.push(`d.CATEGORIA <> '${regras.RESTRITA}'`);
	if (n(q.filial) > 0) { where.push('d.FILIAL = :filial'); repl.filial = n(q.filial); }
	const categoria = texto(q.categoria);
	if (Object.prototype.hasOwnProperty.call(regras.CATEGORIAS, categoria)) {
		if (regras.restrita(categoria) && !folha) throw semFolha();
		where.push('d.CATEGORIA = :categoria');
		repl.categoria = categoria;
	}
	if (regras.LADOS[texto(q.lado)]) { where.push('d.LADO = :lado'); repl.lado = texto(q.lado); }
	if (/^20\d{2}-(0[1-9]|1[0-2])$/.test(texto(q.mes))) { where.push('d.COMPETENCIA = :mes'); repl.mes = `${texto(q.mes)}-01`; }
	if (regras.VALIDADES[texto(q.situacao)]) { where.push(`${f.SQL.SITUACAO(hoje)} = :situacao`); repl.situacao = texto(q.situacao); }
	if (texto(q.texto)) {
		where.push(`(d.TITULO LIKE :busca OR d.OBSERVACAO LIKE :busca OR ${f.SQL.EMPRESA} LIKE :busca OR EXISTS (SELECT 1 FROM ${PRI()}.contador_arquivo x WHERE x.DOCUMENTO_ID = d.ID AND x.NOME LIKE :busca))`);
		repl.busca = curinga(texto(q.texto));
	}
	if (q.avancado) {
		try {
			const c = compilar(q.avancado, f.campos(), { permitido: await f.permitido(req) });
			if (c.sql) where.push(`(${sqlComValores(c, (v) => b.escape(v))})`);
		} catch (e) {
			if (e instanceof ErroFiltro) throw new ErroDocumento(422, e.message);
			throw e;
		}
	}
	const onde = `${FROM()} WHERE ${where.join(' AND ')}`;
	const [t] = await b.consultar(`SELECT COUNT(*) total, COALESCE(SUM(${f.SQL.SITUACAO(hoje)} = 'A_VENCER'), 0) a_vencer, COALESCE(SUM(${f.SQL.SITUACAO(hoje)} = 'VENCIDO'), 0) vencidos ${onde}`, repl);
	if (String(q.somente_total) === '1') return { total: n(t.total) };
	const linhas = await b.consultar(`SELECT ${SELECT()} ${onde} ORDER BY ${ordenacao(q.ordem)}${pagina(q)}`, repl);
	return { total: n(t.total), totais: { a_vencer: n(t.a_vencer), vencidos: n(t.vencidos) }, data: linhas.map((l) => formatar(req, l, hoje)) };
}

/** Linha do documento; com a transação `t`, trava antes. Folha sem a 1077.06: 403. */
async function lerLinha(req, id, t = null) {
	if (t) await b.consultar(`SELECT ID FROM ${PRI()}.contador_documento WHERE ID = :id FOR UPDATE`, { id: n(id) }, t);
	const [l] = n(id) > 0 ? await b.consultar(`SELECT ${SELECT()} ${FROM()} WHERE d.ID = :id`, { id: n(id) }, t) : [];
	if (!l || !(await filiais.liberada(req, n(l.filial)))) throw new ErroDocumento(404, 'Documento não encontrado ou de empresa não liberada para você.');
	if (regras.restrita(l.categoria) && !(await veFolha(req))) throw semFolha();
	return l;
}

const lerArquivos = (id, t = null) => b.consultar(`SELECT ID codigo, NOME nome, TAMANHO tamanho FROM ${PRI()}.contador_arquivo WHERE DOCUMENTO_ID = :id ORDER BY ID`, { id: n(id) }, t);

/** Documento com a lista dos arquivos (sem o conteúdo). */
async function ler(req, id) {
	const l = await lerLinha(req, id);
	return { ...formatar(req, l), lista_arquivos: (await lerArquivos(id)).map((a) => ({ codigo: n(a.codigo), nome: a.nome, tamanho: n(a.tamanho) })) };
}

async function arquivo(req, id, codigo) {
	await lerLinha(req, id);
	const [a] = await b.consultar(`SELECT NOME nome, ARQUIVO conteudo FROM ${PRI()}.contador_arquivo WHERE ID = :codigo AND DOCUMENTO_ID = :id`, { codigo: n(codigo), id: n(id) });
	if (!a) throw new ErroDocumento(404, 'Arquivo não encontrado.');
	return { nome: a.nome, mime: regras.mime(a.nome), conteudo: Buffer.from(a.conteudo) };
}

async function opcoes(req) {
	const { lista } = filtros();
	return {
		empresas: await competenciaFiltros.empresas(req), categorias: lista(regras.CATEGORIAS), restrita: regras.RESTRITA, folha: await veFolha(req), situacoes: lista(regras.VALIDADES), lado: regras.ladoDe(req), dias_aviso: regras.DIAS_AVISO,
		extensoes: Object.keys(regras.TIPOS), limite: regras.LIMITE, limite_total: regras.LIMITE_TOTAL, max_arquivos: regras.MAX_ARQUIVOS,
	};
}

module.exports = { listar, ler, lerLinha, lerArquivos, arquivo, opcoes, veFolha, semFolha, FROM, SELECT, semTabela, PERMISSAO_FOLHA };
