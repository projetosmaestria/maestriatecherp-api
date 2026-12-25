const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const auditoria = require('../../../utils/auditoria');
const conferencia = require('../conferencia_mes');
const documentos = require('./documentos');
const trava = require('./trava');

/*
 * Fechamento do mês fiscal por empresa, sem HTTP (docs/contador/01_decisoes.md, etapa 5). Separado da competência contábil.
 *   situacao    aberto ou fechado, o histórico e os SPEDs já transmitidos;
 *   fechar      confere o mês inteiro de novo (services/contabil/conferencia_mes): item grave impede e os avisos precisam ser
 *               confirmados. Guarda a foto das notas e dos CT-e;
 *   reabrir     exige o motivo e avisa quem fechou;
 *   alteracoes  o que mudou nas notas depois do fechamento (o SAX desktop não conhece a trava).
 * Quem grava na escrita fiscal confere o mês por ./trava.js.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const { ErroConferencia } = conferencia;
const { mesBr, semTabela } = trava;
const MOTIVO = { minimo: 5, maximo: 500 };
const LIMITE = 200;
const NOMES_SPED = { sped_fiscal: 'SPED Fiscal', sped_contribuicoes: 'SPED PIS/COFINS' };
const SEM_ESTRUTURA = 'O banco de dados ainda não foi atualizado para fechar o mês fiscal. Avise o suporte.';

class ErroFechamento extends Error {
	constructor(status, mensagem, detalhes = {}) { super(mensagem); this.status = status; this.detalhes = detalhes; }
}
const usuario = (req) => Number(req.userId) || null;
const LOG = { tabela: 'fiscal_fechamento', entidade: 'Fechamento do mês fiscal' };
const ROTULOS = { SITUACAO: 'Situação', DOCUMENTOS: 'Notas e CT-e', PENDENCIAS: 'Pendências confirmadas', MOTIVO: 'Motivo' };
const lerDetalhes = (v) => { try { return JSON.parse(v || '{}') || {}; } catch (e) { return {}; } };

async function opcional(sql, repl) {
	try { return await b.consultar(sql, repl); } catch (e) { if (semTabela(e)) return []; throw e; }
}
const lerLinha = ({ filial, de }) => opcional(`SELECT f.ID id, f.SITUACAO situacao, f.USUARIO_ID usuario, TRIM(v.NOME) usuario_nome, DATE_FORMAT(f.DATA_FECHAMENTO, '%Y-%m-%d %H:%i') data
	FROM ${trava.TABELA()} f LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = f.USUARIO_ID WHERE f.FILIAL = :filial AND f.COMPETENCIA = :de`, { filial, de }).then((l) => l[0] || null);

/** Nomes dos SPEDs do mês já transmitidos. O de PIS/COFINS vale para todas as empresas do mesmo CNPJ. */
async function transmitidos({ filial, ano, mesNumero }) {
	const repl = { filial, ano, mesNumero };
	const [fiscal, contribuicoes] = await Promise.all([
		opcional(`SELECT 1 ok FROM ${PRI()}.sped_geracao WHERE FILIAL = :filial AND ANO = :ano AND MES = :mesNumero AND SITUACAO = 'T' LIMIT 1`, repl),
		opcional(`SELECT 1 ok FROM ${PRI()}.sped_contrib_geracao g JOIN ${PRI()}.empresas e ON e.FILIAL = :filial AND LEFT(REPLACE(REPLACE(REPLACE(TRIM(e.CNPJ), '.', ''), '/', ''), '-', ''), 8) = g.RAIZ_CNPJ
			WHERE g.ANO = :ano AND g.MES = :mesNumero AND g.SITUACAO = 'TRANSMITIDA' LIMIT 1`, repl),
	]);
	return [fiscal.length && NOMES_SPED.sped_fiscal, contribuicoes.length && NOMES_SPED.sped_contribuicoes].filter(Boolean);
}

const terminado = (ctx) => ctx.mes < ctx.hoje.slice(0, 7);

/** q: { filial, mes: 'AAAA-MM' }. */
async function situacao(req, q, hoje) {
	const ctx = await conferencia.lerPedido(req, q, hoje);
	const linha = await lerLinha(ctx);
	const eventos = linha ? await opcional(`SELECT e.TIPO tipo, DATE_FORMAT(e.DATA_EVENTO, '%Y-%m-%d %H:%i') data, TRIM(v.NOME) usuario, e.MOTIVO motivo, e.DETALHES detalhes FROM ${PRI()}.fiscal_fechamento_evento e
		LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = e.USUARIO_ID WHERE e.FECHAMENTO_ID = :id ORDER BY e.ID DESC LIMIT 50`, { id: linha.id }) : [];
	const fechado = !!linha && linha.situacao === 'FECHADO';
	return {
		filial: ctx.filial, mes: ctx.mes, fechado, terminado: terminado(ctx), usuario: fechado ? linha.usuario_nome || '' : '', data: fechado ? linha.data : null, transmitidos: await transmitidos(ctx),
		eventos: eventos.map(({ detalhes, ...e }) => ({ ...e, usuario: e.usuario || '', motivo: e.motivo || '', ...lerDetalhes(detalhes) })),
	};
}

const assinatura = (i) => `${i.chave}:${i.quantidade || 0}`;

/** Roda a conferência inteira, com as permissões de quem fecha. Os SPEDs vão por último e um de cada vez, porque montam o arquivo. */
async function conferirTudo(req, q, pode, hoje) {
	const pesados = ['sped_fiscal', 'sped_contribuicoes'];
	const leves = Object.keys(conferencia.BLOCOS).filter((x) => !pesados.includes(x));
	const partes = await Promise.all(leves.map((x) => conferencia.conferir(req, x, q, pode, hoje)));
	for (const x of pesados) partes.push(await conferencia.conferir(req, x, q, pode, hoje));
	return partes.flatMap((p) => p.itens);
}
const resumir = (itens) => itens.map((i) => ({ chave: i.chave, titulo: i.titulo, quantidade: i.quantidade || 0, texto: i.texto, assinatura: assinatura(i) }));

/** corpo: { filial, mes, confirmadas: [assinatura] }, com as pendências que o usuário leu e aceitou. */
async function fechar(req, corpo = {}, pode, hoje) {
	const ctx = await conferencia.lerPedido(req, corpo, hoje);
	const nome = `${mesBr(ctx.mes)} da empresa ${ctx.filial}`;
	if (!terminado(ctx)) throw new ErroFechamento(422, 'Só é possível fechar um mês que já terminou.');
	const jaFechado = () => new ErroFechamento(409, `O mês ${nome} já está fechado.`);
	const atual = await lerLinha(ctx);
	if (atual && atual.situacao === 'FECHADO') throw jaFechado();

	const itens = await conferirTudo(req, corpo, pode, hoje);
	const da = (s) => itens.filter((i) => i.situacao === s);
	if (da('BLOQUEADO').length) throw new ErroFechamento(422, `Para fechar o mês, é preciso ter permissão para conferir: ${da('BLOQUEADO').map((i) => i.titulo).join(', ')}.`, { tipo: 'sem_permissao', pendencias: resumir(da('BLOQUEADO')) });
	if (da('GRAVE').length) throw new ErroFechamento(422, `Resolva antes de fechar o mês: ${da('GRAVE').map((i) => i.titulo).join('; ')}.`, { tipo: 'grave', pendencias: resumir(da('GRAVE')) });
	const avisos = resumir(da('AVISO'));
	const confirmadas = new Set((Array.isArray(corpo.confirmadas) ? corpo.confirmadas : []).map(String));
	if (avisos.some((a) => !confirmadas.has(a.assinatura))) throw new ErroFechamento(409, 'Há pendências que não impedem o fechamento, mas precisam ser confirmadas.', { tipo: 'confirmar', pendencias: avisos });

	const pendencias = avisos.map((a) => `${a.titulo}: ${a.texto}`);
	let feito;
	try {
		feito = await b.emTransacao(null, async (transaction) => {
			await b.executar(`INSERT IGNORE INTO ${trava.TABELA()} (FILIAL, COMPETENCIA) VALUES (:filial, :de)`, ctx, transaction);
			const [linha] = await b.consultar(`SELECT ID id, SITUACAO situacao FROM ${trava.TABELA()} WHERE FILIAL = :filial AND COMPETENCIA = :de FOR UPDATE`, ctx, transaction);
			if (linha.situacao === 'FECHADO') throw jaFechado();
			await b.executar(`UPDATE ${trava.TABELA()} SET SITUACAO = 'FECHADO', USUARIO_ID = :usuario, DATA_FECHAMENTO = :agora WHERE ID = :id`, { id: linha.id, usuario: usuario(req), agora: new Date() }, transaction);
			const total = await documentos.gravarFoto(linha.id, await documentos.atuais(ctx, transaction), transaction);
			await gravarEvento(req, linha.id, 'FECHAMENTO', null, { pendencias, documentos: total }, transaction);
			return { id: linha.id, documentos: total };
		});
	} catch (e) {
		if (semTabela(e)) throw new ErroFechamento(409, SEM_ESTRUTURA);
		throw e;
	}
	await auditoria.registrar(req, {
		...LOG, registroId: feito.id, acao: 'A', descricao: `Mês fiscal ${nome} fechado`, rotulos: ROTULOS,
		antes: { SITUACAO: 'Aberto' }, depois: { SITUACAO: 'Fechado', DOCUMENTOS: feito.documentos, PENDENCIAS: pendencias.join(' | ') },
	});
	return { documentos: feito.documentos, message: `Mês ${nome} fechado.` };
}

function gravarEvento(req, id, tipo, motivo, detalhes, transaction) {
	return b.inserir(`INSERT INTO ${PRI()}.fiscal_fechamento_evento (FECHAMENTO_ID, TIPO, USUARIO_ID, DATA_EVENTO, MOTIVO, DETALHES) VALUES (:id, :tipo, :usuario, :agora, :motivo, :detalhes)`,
		{ id, tipo, usuario: usuario(req), agora: new Date(), motivo, detalhes: JSON.stringify(detalhes) }, transaction);
}

/** corpo: { filial, mes, motivo }. */
async function reabrir(req, corpo = {}, hoje) {
	const ctx = await conferencia.lerPedido(req, corpo, hoje);
	const nome = `${mesBr(ctx.mes)} da empresa ${ctx.filial}`;
	const motivo = String(corpo.motivo ?? '').trim();
	if (motivo.length < MOTIVO.minimo || motivo.length > MOTIVO.maximo) throw new ErroFechamento(422, `Informe o motivo da reabertura, com ${MOTIVO.minimo} a ${MOTIVO.maximo} caracteres.`);
	const enviados = await transmitidos(ctx);
	const naoFechado = () => new ErroFechamento(409, `O mês ${nome} não está fechado.`);
	let linha;
	try {
		linha = await b.emTransacao(null, async (transaction) => {
			const [l] = await b.consultar(`SELECT ID id, SITUACAO situacao, USUARIO_ID usuario FROM ${trava.TABELA()} WHERE FILIAL = :filial AND COMPETENCIA = :de FOR UPDATE`, ctx, transaction);
			if (!l || l.situacao !== 'FECHADO') throw naoFechado();
			await b.executar(`UPDATE ${trava.TABELA()} SET SITUACAO = 'ABERTO' WHERE ID = :id`, { id: l.id }, transaction);
			await gravarEvento(req, l.id, 'REABERTURA', motivo, { transmitidos: enviados }, transaction);
			return l;
		});
	} catch (e) {
		if (semTabela(e)) throw naoFechado();
		throw e;
	}
	await auditoria.registrar(req, { ...LOG, registroId: linha.id, acao: 'A', descricao: `Mês fiscal ${nome} reaberto`, rotulos: ROTULOS, antes: { SITUACAO: 'Fechado' }, depois: { SITUACAO: 'Aberto', MOTIVO: motivo } });
	if (Number(linha.usuario) > 0 && Number(linha.usuario) !== usuario(req)) {
		await require('../../../utils/notificacao').criar(linha.usuario, {
			tipo: 'FISCAL', titulo: `Mês fiscal ${mesBr(ctx.mes)} reaberto`, mensagem: `O mês ${nome}, que você fechou, foi reaberto. Motivo: ${motivo}`,
			link: 'accounting/month_check', registroTabela: LOG.tabela, registroId: linha.id,
		}).catch((e) => console.error('Fechamento do mês fiscal: não foi possível avisar quem fechou:', e.message));
	}
	const retificar = enviados.length ? ` ${enviados.join(' e ')} já ${enviados.length > 1 ? 'foram transmitidos' : 'foi transmitido'}: se algo mudar, gere e envie o arquivo retificador.` : '';
	return { transmitidos: enviados, message: `Mês ${nome} reaberto.${retificar}` };
}

/** Notas e CT-e que mudaram depois do fechamento. Mês aberto = lista vazia. */
async function alteracoes(req, q, hoje) {
	const ctx = await conferencia.lerPedido(req, q, hoje);
	const linha = await lerLinha(ctx);
	if (!linha || linha.situacao !== 'FECHADO') return { fechado: false, total: 0, data: [] };
	const lista = await documentos.mudancas(linha.id, ctx);
	return { fechado: true, total: lista.length, data: lista.slice(0, LIMITE) };
}

module.exports = { situacao, fechar, reabrir, alteracoes, lerLinha, ErroFechamento, ErroConferencia };
