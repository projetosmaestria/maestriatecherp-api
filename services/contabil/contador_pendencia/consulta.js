const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const filiais = require('../../../utils/filiais_usuario');
const { compilar, sqlComValores, ErroFiltro } = require('../../../utils/filtro_avancado');
const competenciaFiltros = require('../../../controllers/contabil/competencia_filtros');
const regras = require('./regras');

/* Pendências com o contador: consultas. */

const { ErroPendencia, texto } = regras;
const filtros = () => require('../../../controllers/contabil/contador_pendencia_filtros');
const PRI = () => bancoEmpresa.banco('principal');
const n = (v) => Number(v) || 0;
const curinga = (t) => `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const semTabela = (e) => /doesn't exist|ER_NO_SUCH_TABLE|Unknown column/i.test(e.message);
const QUANDO = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d %H:%i')`;

const SELECT = () => `p.ID codigo, p.FILIAL filial, ${filtros().SQL.EMPRESA} empresa, p.TITULO titulo, DATE_FORMAT(p.PRAZO, '%Y-%m-%d') prazo, p.LADO lado, p.SITUACAO situacao, p.MOTIVO motivo,
	p.ID_USUARIO usuario, TRIM(u.NOME) aberta_por, ${QUANDO('p.DATA_INCLUSAO')} aberta_em, ${QUANDO('p.DATA_MOVIMENTO')} movimento_em, ${filtros().SQL.QTD_MENSAGENS()} mensagens,
	(SELECT COUNT(*) FROM ${PRI()}.contador_pendencia_mensagem r WHERE r.PENDENCIA_ID = p.ID AND r.LADO <> p.LADO) respostas`;
const FROM = () => `FROM ${PRI()}.contador_pendencia p ${filtros().SQL.JUNCOES()}`;

const ORDEM = () => {
	const S = filtros().SQL;
	return {
		titulo: 'p.TITULO', empresa: S.EMPRESA, vez: S.VEZ, situacao: "FIELD(p.SITUACAO, 'ABERTA', 'RESPONDIDA', 'CONCLUIDA', 'CANCELADA')", movimento: 'p.DATA_MOVIMENTO',
		lado: 'p.LADO', aberta_por: 'u.NOME', abertura: 'p.DATA_INCLUSAO', mensagens: S.QTD_MENSAGENS(), codigo: 'p.ID',
	};
};
const PADRAO = 'p.DATA_MOVIMENTO DESC, p.ID DESC';
function ordenacao(pedida) {
	try {
		const [o] = JSON.parse(pedida || '[]');
		const colunas = ORDEM();
		const direcao = String(o && o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (o && o.campo === 'prazo') return `(p.PRAZO IS NULL), p.PRAZO ${direcao}, ${PADRAO}`; // sem prazo sempre no fim
		if (o && Object.prototype.hasOwnProperty.call(colunas, o.campo)) return `${colunas[o.campo]} ${direcao}, ${PADRAO}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return PADRAO;
}
const pagina = (q) => { const l = q.limit === undefined ? 50 : parseInt(q.limit, 10); return l > 0 ? ` LIMIT ${Math.min(l, 1000)} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : ''; };

function formatar(req, l, hoje = regras.hojeSP()) {
	const meu = regras.ladoDe(req) === l.lado;
	const ativa = regras.ativa(l.situacao);
	const vez = regras.vez(l);
	return {
		codigo: n(l.codigo), filial: n(l.filial), empresa: l.empresa || '', titulo: l.titulo, prazo: l.prazo || null, lado: l.lado, lado_nome: regras.LADOS[l.lado], situacao: l.situacao, situacao_nome: regras.SITUACOES[l.situacao], motivo: l.motivo || '',
		vez, minha_vez: vez === regras.ladoDe(req), faltam: l.situacao === 'ABERTA' && l.prazo ? Math.round((Date.parse(`${l.prazo}T00:00:00Z`) - Date.parse(`${hoje}T00:00:00Z`)) / 86400000) : null,
		aberta_por: l.aberta_por || '', aberta_em: l.aberta_em, movimento_em: l.movimento_em, mensagens: n(l.mensagens),
		// O que este lado pode fazer agora (a permissão é conferida à parte). Só quem pediu altera, conclui, reabre, cancela ou exclui
		meu_pedido: meu, pode: { responder: ativa, alterar: meu && ativa, concluir: meu && ativa, reabrir: meu && l.situacao === 'CONCLUIDA', cancelar: meu && ativa, excluir: meu && l.situacao === 'ABERTA' && !n(l.respostas) },
	};
}

async function listar(req, q = {}) {
	const f = filtros();
	const where = [`1 = 1${await filiais.condicao(req, 'p.FILIAL')}`];
	const repl = {};
	if (n(q.filial) > 0) { where.push('p.FILIAL = :filial'); repl.filial = n(q.filial); }
	if (regras.LADOS[texto(q.lado)]) { where.push('p.LADO = :lado'); repl.lado = texto(q.lado); }
	const situacao = texto(q.situacao);
	if (situacao === 'PENDENTES') where.push("p.SITUACAO IN ('ABERTA', 'RESPONDIDA')");
	else if (situacao === 'MINHA_VEZ') { where.push(`${f.SQL.VEZ} = :meu`); repl.meu = regras.ladoDe(req); }
	else if (regras.SITUACOES[situacao]) { where.push('p.SITUACAO = :situacao'); repl.situacao = situacao; }
	if (texto(q.texto)) {
		where.push(`(p.TITULO LIKE :busca OR ${f.SQL.EMPRESA} LIKE :busca OR EXISTS (SELECT 1 FROM ${PRI()}.contador_pendencia_mensagem x WHERE x.PENDENCIA_ID = p.ID AND x.TEXTO LIKE :busca))`);
		repl.busca = curinga(texto(q.texto));
	}
	if (q.avancado) {
		try {
			const c = compilar(q.avancado, f.campos(), { permitido: await f.permitido(req) });
			if (c.sql) where.push(`(${sqlComValores(c, (v) => b.escape(v))})`);
		} catch (e) {
			if (e instanceof ErroFiltro) throw new ErroPendencia(422, e.message);
			throw e;
		}
	}
	const onde = `${FROM()} WHERE ${where.join(' AND ')}`;
	const [t] = await b.consultar(`SELECT COUNT(*) total, COALESCE(SUM(${f.SQL.VEZ} = :ladoTotal), 0) minha_vez ${onde}`, { ...repl, ladoTotal: regras.ladoDe(req) });
	if (String(q.somente_total) === '1') return { total: n(t.total) };
	const linhas = await b.consultar(`SELECT ${SELECT()} ${onde} ORDER BY ${ordenacao(q.ordem)}${pagina(q)}`, repl);
	return { total: n(t.total), totais: { minha_vez: n(t.minha_vez) }, data: linhas.map((l) => formatar(req, l)) };
}

const naoAchou = () => new ErroPendencia(404, 'Pendência não encontrada ou de empresa não liberada para você.');

/** Linha da pendência; com a transação `t`, trava antes a pendência. */
async function lerLinha(req, id, t = null) {
	if (t) await b.consultar(`SELECT ID FROM ${PRI()}.contador_pendencia WHERE ID = :id FOR UPDATE`, { id: n(id) }, t);
	const [l] = n(id) > 0 ? await b.consultar(`SELECT ${SELECT()} ${FROM()} WHERE p.ID = :id`, { id: n(id) }, t) : [];
	if (!l || !(await filiais.liberada(req, n(l.filial)))) throw naoAchou();
	return l;
}

/** Pendência com a conversa e os anexos (sem o conteúdo deles). */
async function ler(req, id) {
	const l = await lerLinha(req, id);
	const [mensagens, arquivos] = await Promise.all([
		b.consultar(`SELECT m.ID codigo, m.LADO lado, m.TEXTO texto, m.ID_USUARIO usuario, TRIM(u.NOME) autor, ${QUANDO('m.DATA_INCLUSAO')} em FROM ${PRI()}.contador_pendencia_mensagem m
			LEFT JOIN ${bancoEmpresa.banco('publico')}.cad_vend u ON u.CODIGO = m.ID_USUARIO WHERE m.PENDENCIA_ID = :id ORDER BY m.ID`, { id: n(id) }),
		b.consultar(`SELECT a.ID codigo, a.MENSAGEM_ID mensagem, a.NOME nome, a.TAMANHO tamanho FROM ${PRI()}.contador_arquivo a JOIN ${PRI()}.contador_pendencia_mensagem m ON m.ID = a.MENSAGEM_ID WHERE m.PENDENCIA_ID = :id ORDER BY a.ID`, { id: n(id) }),
	]);
	return {
		...formatar(req, l),
		conversa: mensagens.map((m) => ({
			codigo: n(m.codigo), lado: m.lado, lado_nome: regras.LADOS[m.lado], texto: m.texto || '', autor: m.autor || '', em: m.em, minha: n(m.usuario) === n(req.userId),
			arquivos: arquivos.filter((a) => n(a.mensagem) === n(m.codigo)).map((a) => ({ codigo: n(a.codigo), nome: a.nome, tamanho: n(a.tamanho) })),
		})),
	};
}

async function arquivo(req, id, codigo) {
	await lerLinha(req, id);
	const [a] = await b.consultar(`SELECT a.NOME nome, a.ARQUIVO conteudo FROM ${PRI()}.contador_arquivo a JOIN ${PRI()}.contador_pendencia_mensagem m ON m.ID = a.MENSAGEM_ID WHERE a.ID = :codigo AND m.PENDENCIA_ID = :id`, { codigo: n(codigo), id: n(id) });
	if (!a) throw new ErroPendencia(404, 'Arquivo não encontrado.');
	return { nome: a.nome, mime: regras.mime(a.nome), conteudo: Buffer.from(a.conteudo) };
}

async function opcoes(req) {
	return { empresas: await competenciaFiltros.empresas(req), situacoes: filtros().lista(regras.SITUACOES), lado: regras.ladoDe(req), extensoes: Object.keys(regras.TIPOS), limite: regras.LIMITE, limite_total: regras.LIMITE_TOTAL, max_arquivos: regras.MAX_ARQUIVOS };
}

module.exports = { listar, ler, lerLinha, arquivo, opcoes, FROM, SELECT, semTabela };
