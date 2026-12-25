const crypto = require('crypto');
const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const auditoria = require('../../../utils/auditoria');
const filiais = require('../../../utils/filiais_usuario');
const { tamanhoMaximo, maxPacote } = require('../../vendas/anexos_venda');
const consulta = require('./consulta');
const titulo = require('./titulo');
const avisos = require('./avisos');
const regras = require('./regras');

/*
 * Guias e impostos: gravação e log de alterações (docs/contador/01_decisoes.md, etapa 6, entrega 1). A guia não é alterada
 * depois de enviada: a correção é uma guia que substitui a anterior. Substituir ou cancelar exclui a conta a pagar em aberto;
 * paga, a API recusa.
 */

const { ErroGuia, texto } = regras;
const PRI = () => bancoEmpresa.banco('principal');
const n = (v) => Number(v) || 0;
const ROTULOS = {
	empresa: 'Empresa', guia: 'Guia', competencia: 'Mês', vencimento: 'Vencimento', valor: 'Valor', codigo_barras: 'Código de barras', observacao: 'Observação', arquivo: 'Arquivo', substitui: 'Substitui a guia',
	situacao: 'Situação', motivo: 'Motivo do cancelamento', conta_pagar: 'Conta a pagar',
};
const paraLog = (g, extra = {}) => ({ empresa: g.empresa || g.filial, guia: regras.nomeGuia(g), competencia: regras.mesBr(g.competencia), vencimento: g.vencimento, valor: regras.moeda(g.valor), codigo_barras: g.codigo_barras || '', observacao: g.observacao || '', ...extra });
const registrar = (req, g, acao, antes, depois, descricao) => auditoria.registrar(req, { tabela: 'contador_guia', entidade: 'Guia de imposto', registroId: n(g.codigo), acao, antes, depois, rotulos: ROTULOS, descricao });
const registrarTitulo = (req, codigo, acao, antes, depois, descricao) => auditoria.registrar(req, { ...titulo.LOG, registroId: codigo, acao, antes, depois, descricao });
const semEstrutura = (e) => { if (consulta.semTabela(e)) throw new ErroGuia(409, 'O banco de dados ainda não foi atualizado para as guias. Avise o suporte.'); throw e; };

/** Guias ativas do mesmo tipo, mês e empresa (em "Outra guia", com o mesmo nome). */
const repetidas = (l) => b.consultar(`SELECT ${consulta.SELECT()} ${consulta.FROM()} WHERE g.FILIAL = :filial AND g.TIPO = :tipo AND g.COMPETENCIA = :competencia AND g.SITUACAO = 'ATIVA' AND IFNULL(g.DESCRICAO, '') = :descricao ORDER BY g.ID DESC`,
	{ filial: l.FILIAL, tipo: l.TIPO, competencia: l.COMPETENCIA, descricao: l.DESCRICAO || '' });

/** Envia a guia. corpo.substitui = guia corrigida por esta; corpo.confirmar_repetida = já viu o aviso de guia repetida. */
async function enviar(req, corpo = {}) {
	const { linha, pdf, erros } = regras.lerGuia(corpo, Math.min(regras.LIMITE, tamanhoMaximo(await maxPacote())));
	if (erros.length) throw new ErroGuia(422, erros.join('<br>'), { erros });
	if (!(await filiais.liberada(req, linha.FILIAL))) throw new ErroGuia(404, 'Empresa não encontrada ou não liberada para você.');
	const substitui = n(corpo.substitui) || null;
	if (!substitui && corpo.confirmar_repetida !== true) {
		const iguais = await repetidas(linha).catch(semEstrutura);
		if (iguais.length) {
			const g = iguais[0];
			throw new ErroGuia(409, `Já existe ${regras.nomeGuia(g)} de ${regras.mesBr(g.competencia)} para esta empresa: R$ ${regras.moeda(g.valor)}, vencimento em ${regras.br(g.vencimento)}, situação "${regras.SITUACOES[g.situacao]}".`,
				{ repetida: { codigo: n(g.codigo), paga: g.situacao === 'PAGA' } });
		}
	}
	const r = await b.emTransacao(null, async (t) => {
		let antiga = null;
		let excluido = null;
		if (substitui) {
			antiga = await consulta.lerLinha(req, substitui, t);
			if (antiga.gravada !== 'ATIVA') throw new ErroGuia(409, `A guia ${substitui} já foi ${antiga.gravada === 'CANCELADA' ? 'cancelada' : 'substituída'}.`);
			if (antiga.situacao === 'PAGA') throw new ErroGuia(409, 'A guia já foi paga e não pode ser substituída. Se faltou valor, envie outra guia só com a diferença.');
			if (n(antiga.filial) !== linha.FILIAL) throw new ErroGuia(422, 'A guia nova precisa ser da mesma empresa da guia substituída.');
			excluido = await titulo.excluir(antiga, 'substituir a guia', t);
			await b.executar(`UPDATE ${PRI()}.contador_guia SET SITUACAO = 'SUBSTITUIDA', PAGAR_ID = NULL WHERE ID = :id`, { id: substitui }, t);
		}
		const campos = { ...linha, SUBSTITUI_ID: substitui, ID_USUARIO: n(req.userId) || null };
		const codigo = await b.inserir(`INSERT INTO ${PRI()}.contador_guia (${Object.keys(campos).join(', ')}, DATA_INCLUSAO) VALUES (${Object.keys(campos).map((c) => `:${c}`).join(', ')}, NOW())`, campos, t);
		await b.inserir(`INSERT INTO ${PRI()}.contador_arquivo (GUIA_ID, NOME, TAMANHO, SHA256, ARQUIVO, ID_USUARIO, DATA_INCLUSAO) VALUES (:codigo, :nome, :tamanho, :sha, :conteudo, :usuario, NOW())`,
			{ codigo, nome: pdf.nome, tamanho: pdf.conteudo.length, sha: crypto.createHash('sha256').update(pdf.conteudo).digest('hex'), conteudo: pdf.conteudo, usuario: n(req.userId) || null }, t);
		return { codigo: n(codigo), antiga, excluido };
	}).catch(semEstrutura);
	const nova = await consulta.lerLinha(req, r.codigo);
	await registrar(req, nova, 'I', null, paraLog(nova, { arquivo: pdf.nome, substitui: substitui || '' }));
	if (r.antiga) await registrar(req, r.antiga, 'A', { situacao: regras.SITUACOES[r.antiga.situacao] }, { situacao: regras.SITUACOES.SUBSTITUIDA }, `Substituída pela guia ${r.codigo}`);
	if (r.excluido) await registrarTitulo(req, r.excluido.codigo, 'E', r.excluido.antes, null, `Guia ${substitui} substituída: título excluído`);
	// O aviso sai depois da resposta: o e-mail pode demorar
	const aviso = avisos.chegada(nova, { usuario: req.userId, substituida: substitui, tituloExcluido: r.excluido && r.excluido.codigo });
	return { codigo: r.codigo, aviso };
}

/** Exclui as guias que nunca tiveram conta a pagar nem substituição, todas ou nenhuma. As outras são canceladas. */
async function excluir(req, codigos) {
	const ids = [...new Set((Array.isArray(codigos) ? codigos : [codigos]).map(Number).filter((x) => x > 0))];
	if (!ids.length) throw new ErroGuia(422, 'Escolha as guias.');
	const linhas = await b.emTransacao(null, async (t) => {
		const l = [];
		for (const id of ids.sort((x, y) => x - y)) l.push(await consulta.lerLinha(req, id, t));
		const presas = l.filter((g) => g.gravada !== 'ATIVA' || g.pagar || g.substitui);
		if (presas.length) {
			const motivo = (g) => (g.gravada !== 'ATIVA' ? 'já foi cancelada ou substituída e fica no histórico' : g.situacao === 'PAGA' ? 'já foi paga' : g.pagar ? 'já teve conta a pagar. Cancele em vez de excluir' : 'substituiu outra guia. Cancele em vez de excluir');
			throw new ErroGuia(409, `Nenhuma guia foi excluída:<br>${presas.map((g) => `${regras.nomeGuia(g)} de ${regras.mesBr(g.competencia)} (${n(g.codigo)}): ${motivo(g)}.`).join('<br>')}`, { impedem: presas.map((g) => n(g.codigo)) });
		}
		await b.executar(`DELETE FROM ${PRI()}.contador_guia WHERE ID IN (:ids)`, { ids }, t);
		return l;
	});
	for (const g of linhas) await registrar(req, g, 'E', paraLog(g), null);
	return { excluidas: linhas.length };
}

/** Cancela a guia, com o motivo. A conta a pagar em aberto é excluída, e isso pede também a permissão de gerar a conta. */
async function cancelar(req, id, corpo = {}, podeTitulo = async () => true) {
	const motivo = texto(corpo.motivo);
	if (motivo.length < 5 || motivo.length > 255) throw new ErroGuia(422, 'Informe o motivo do cancelamento (de 5 a 255 caracteres).');
	const { g, excluido } = await b.emTransacao(null, async (t) => {
		const linha = await consulta.lerLinha(req, id, t);
		if (linha.gravada !== 'ATIVA') throw new ErroGuia(409, `A guia já foi ${linha.gravada === 'CANCELADA' ? 'cancelada' : 'substituída'}.`);
		if (linha.situacao === 'PAGA') throw new ErroGuia(409, 'A guia já foi paga e não pode ser cancelada.');
		if (n(linha.titulo) && !(await podeTitulo())) throw new ErroGuia(403, 'Esta guia tem uma conta a pagar, que é excluída no cancelamento. Peça a quem tem a permissão Gerar conta a pagar (1076.04).');
		const e = await titulo.excluir(linha, 'cancelar a guia', t);
		await b.executar(`UPDATE ${PRI()}.contador_guia SET SITUACAO = 'CANCELADA', MOTIVO = :motivo, PAGAR_ID = NULL WHERE ID = :id`, { motivo, id: n(id) }, t);
		return { g: linha, excluido: e };
	});
	await registrar(req, g, 'A', { situacao: regras.SITUACOES[g.situacao], motivo: '' }, { situacao: regras.SITUACOES.CANCELADA, motivo });
	if (excluido) await registrarTitulo(req, excluido.codigo, 'E', excluido.antes, null, `Guia ${n(id)} cancelada: título excluído`);
	return { titulo_excluido: excluido ? excluido.codigo : null };
}

/** Gera a conta a pagar da guia: { fornecedor, plano, centro }. */
async function gerarConta(req, id, corpo = {}) {
	const { g, r } = await b.emTransacao(null, async (t) => {
		const linha = await consulta.lerLinha(req, id, t);
		if (linha.gravada !== 'ATIVA') throw new ErroGuia(409, 'A guia foi cancelada ou substituída.');
		if (n(linha.titulo)) throw new ErroGuia(409, `Esta guia já tem a conta a pagar ${n(linha.titulo)}.`);
		const feito = await titulo.criar(linha, corpo, n(req.userId), t);
		await b.executar(`UPDATE ${PRI()}.contador_guia SET PAGAR_ID = :titulo WHERE ID = :id`, { titulo: feito.codigo, id: n(id) }, t);
		return { g: linha, r: feito };
	});
	await registrarTitulo(req, r.codigo, 'I', null, r.depois, `doc. ${r.documento} (guia ${n(id)})`);
	await registrar(req, g, 'A', { situacao: regras.SITUACOES.RECEBIDA, conta_pagar: '' }, { situacao: regras.SITUACOES.GERADA, conta_pagar: r.codigo });
	return { titulo: r.codigo, documento: r.documento };
}

async function padroesDaConta(req, id) {
	const g = await consulta.lerLinha(req, id);
	return titulo.padroes({ filial: n(g.filial), tipo: g.tipo });
}

module.exports = { ...consulta, enviar, excluir, cancelar, gerarConta, padroesDaConta, regras, ErroGuia };
