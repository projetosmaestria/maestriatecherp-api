const crypto = require('crypto');
const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const auditoria = require('../../../utils/auditoria');
const filiais = require('../../../utils/filiais_usuario');
const { tamanhoMaximo, maxPacote } = require('../../vendas/anexos_venda');
const consulta = require('./consulta');
const avisos = require('./avisos');
const regras = require('./regras');

/*
 * Pendências com o contador: gravação e log de alterações (docs/contador/01_decisoes.md, etapa 6, entrega 2). As mensagens não
 * são alteradas nem excluídas. Respondida pelo outro lado, a pendência não é mais excluída: só cancelada, com o motivo.
 */

const { ErroPendencia, texto } = regras;
const PRI = () => bancoEmpresa.banco('principal');
const n = (v) => Number(v) || 0;
const ROTULOS = { empresa: 'Empresa', titulo: 'Título', prazo: 'Prazo', lado: 'Quem pediu', situacao: 'Situação', motivo: 'Motivo do cancelamento', mensagem: 'Mensagem', arquivos: 'Arquivos' };
const registrar = (req, p, acao, antes, depois, descricao) => auditoria.registrar(req, { tabela: 'contador_pendencia', entidade: 'Pendência com o contador', registroId: n(p.codigo), acao, antes, depois, rotulos: ROTULOS, descricao });
const paraLog = (p, extra = {}) => ({ empresa: p.empresa || p.filial, titulo: p.titulo, prazo: p.prazo || '', lado: regras.LADOS[p.lado], situacao: regras.SITUACOES[p.situacao], ...extra });
const daMensagem = (m) => ({ mensagem: m.texto.slice(0, 500), arquivos: m.arquivos.map((a) => a.nome).join(', ') });
const semEstrutura = (e) => { if (consulta.semTabela(e)) throw new ErroPendencia(409, 'O banco de dados ainda não foi atualizado para as pendências. Avise o suporte.'); throw e; };
const limiteArquivo = async () => Math.min(regras.LIMITE, tamanhoMaximo(await maxPacote()));
const invalido = (erros) => { if (erros.length) throw new ErroPendencia(422, erros.join('<br>'), { erros }); };

async function gravarMensagem(req, pendencia, m, t) {
	const usuario = n(req.userId) || null;
	const codigo = await b.inserir(`INSERT INTO ${PRI()}.contador_pendencia_mensagem (PENDENCIA_ID, LADO, TEXTO, ID_USUARIO, DATA_INCLUSAO) VALUES (:pendencia, :lado, :texto, :usuario, NOW())`,
		{ pendencia, lado: regras.ladoDe(req), texto: m.texto || null, usuario }, t);
	for (const a of m.arquivos) {
		await b.inserir(`INSERT INTO ${PRI()}.contador_arquivo (MENSAGEM_ID, NOME, TAMANHO, SHA256, ARQUIVO, ID_USUARIO, DATA_INCLUSAO) VALUES (:codigo, :nome, :tamanho, :sha, :conteudo, :usuario, NOW())`,
			{ codigo, nome: a.nome, tamanho: a.conteudo.length, sha: crypto.createHash('sha256').update(a.conteudo).digest('hex'), conteudo: a.conteudo, usuario }, t);
	}
	return n(codigo);
}

const JA = { CONCLUIDA: 'já foi concluída', CANCELADA: 'já foi cancelada', ABERTA: 'está aberta', RESPONDIDA: 'está respondida' };
const exigirAtiva = (p) => { if (!regras.ativa(p.situacao)) throw new ErroPendencia(409, `A pendência ${JA[p.situacao]}.`); };
/** Só o lado que pediu: o outro responde, mas não decide que está resolvido. */
function exigirQuemPediu(req, p, acao) {
	if (regras.ladoDe(req) !== p.lado) throw new ErroPendencia(409, `Só ${p.lado === 'CONTADOR' ? 'o contador, que abriu a pendência, pode' : 'a empresa, que abriu a pendência, pode'} ${acao}.`);
}

/** Trava a pendência, confere e executa numa transação: { antes, depois }. */
async function mudar(req, id, conferir, gravar) {
	const antes = await b.emTransacao(null, async (t) => {
		const p = await consulta.lerLinha(req, id, t);
		conferir(p);
		await gravar(p, t);
		return p;
	}).catch(semEstrutura);
	return { antes, depois: await consulta.lerLinha(req, id) };
}
const situar = (id, situacao, t, motivo = null) => b.executar(`UPDATE ${PRI()}.contador_pendencia SET SITUACAO = :situacao, MOTIVO = :motivo, DATA_MOVIMENTO = NOW() WHERE ID = :id`, { id: n(id), situacao, motivo }, t);
const avisar = (req, p, acao, resumo = '') => avisos.movimento(p, acao, { lado: regras.ladoDe(req), usuario: req.userId, texto: resumo.slice(0, 200) });
const resumoDe = (m) => m.texto || (m.arquivos.length === 1 ? `Arquivo: ${m.arquivos[0].nome}` : `${m.arquivos.length} arquivos`);

/** Abre a pendência: { filial, titulo, prazo, texto, arquivos }. O outro lado é avisado. */
async function abrir(req, corpo = {}) {
	const { linha, erros } = regras.lerDados(corpo);
	const m = regras.lerMensagem(corpo, await limiteArquivo(), { exigirTexto: 'Escreva o que você precisa.' });
	const filial = n(corpo.filial);
	invalido([...(filial ? [] : ['Escolha a empresa.']), ...erros, ...m.erros]);
	if (!(await filiais.liberada(req, filial))) throw new ErroPendencia(404, 'Empresa não encontrada ou não liberada para você.');
	const codigo = await b.emTransacao(null, async (t) => {
		const id = await b.inserir(`INSERT INTO ${PRI()}.contador_pendencia (FILIAL, TITULO, PRAZO, LADO, SITUACAO, ID_USUARIO, DATA_INCLUSAO, DATA_MOVIMENTO) VALUES (:filial, :TITULO, :PRAZO, :lado, 'ABERTA', :usuario, NOW(), NOW())`,
			{ ...linha, filial, lado: regras.ladoDe(req), usuario: n(req.userId) || null }, t);
		await gravarMensagem(req, n(id), m, t);
		return n(id);
	}).catch(semEstrutura);
	const nova = await consulta.lerLinha(req, codigo);
	await registrar(req, nova, 'I', null, paraLog(nova, daMensagem(m)), nova.titulo);
	return { codigo, avisados: await avisar(req, nova, 'abrir', resumoDe(m)) };
}

/** Mensagem na conversa. De quem foi pedido, a pendência fica respondida; de quem pediu, volta a aguardar o outro lado. */
async function responder(req, id, corpo = {}) {
	const m = regras.lerMensagem(corpo, await limiteArquivo());
	invalido(m.erros);
	const { antes, depois } = await mudar(req, id, exigirAtiva, async (p, t) => {
		await gravarMensagem(req, n(id), m, t);
		await situar(id, regras.ladoDe(req) === p.lado ? 'ABERTA' : 'RESPONDIDA', t);
	});
	await registrar(req, depois, 'A', { situacao: regras.SITUACOES[antes.situacao] }, { situacao: regras.SITUACOES[depois.situacao], ...daMensagem(m) }, depois.titulo);
	return { situacao: depois.situacao, avisados: await avisar(req, depois, 'responder', resumoDe(m)) };
}

/** Título e prazo. */
async function alterar(req, id, corpo = {}) {
	const { antes, depois } = await mudar(req, id, (p) => { exigirAtiva(p); exigirQuemPediu(req, p, 'alterar o título e o prazo'); }, async (p, t) => {
		const { linha, erros } = regras.lerDados(corpo, { atual: p.prazo });
		invalido(erros);
		await b.executar(`UPDATE ${PRI()}.contador_pendencia SET TITULO = :TITULO, PRAZO = :PRAZO WHERE ID = :id`, { ...linha, id: n(id) }, t);
	});
	await registrar(req, depois, 'A', paraLog(antes), paraLog(depois), depois.titulo);
}

async function concluir(req, id) {
	const { antes, depois } = await mudar(req, id, (p) => { exigirAtiva(p); exigirQuemPediu(req, p, 'concluir'); }, (p, t) => situar(id, 'CONCLUIDA', t));
	await registrar(req, depois, 'A', paraLog(antes), paraLog(depois), depois.titulo);
	return { avisados: await avisar(req, depois, 'concluir') };
}

/** Concluída por engano ou incompleta: volta para aberta, com a explicação na conversa. */
async function reabrir(req, id, corpo = {}) {
	const m = regras.lerMensagem(corpo, await limiteArquivo(), { exigirTexto: 'Escreva o que ainda falta.' });
	invalido(m.erros);
	const { antes, depois } = await mudar(req, id, (p) => {
		if (p.situacao !== 'CONCLUIDA') throw new ErroPendencia(409, `Só a pendência concluída é reaberta. Esta ${JA[p.situacao]}.`);
		exigirQuemPediu(req, p, 'reabrir');
	}, async (p, t) => { await gravarMensagem(req, n(id), m, t); await situar(id, 'ABERTA', t); });
	await registrar(req, depois, 'A', paraLog(antes), paraLog(depois, daMensagem(m)), depois.titulo);
	return { avisados: await avisar(req, depois, 'reabrir', resumoDe(m)) };
}

async function cancelar(req, id, corpo = {}) {
	const motivo = texto(corpo.motivo);
	if (motivo.length < 5 || motivo.length > 255) throw new ErroPendencia(422, 'Informe o motivo do cancelamento (de 5 a 255 caracteres).');
	const { antes, depois } = await mudar(req, id, (p) => { exigirAtiva(p); exigirQuemPediu(req, p, 'cancelar'); }, (p, t) => situar(id, 'CANCELADA', t, motivo));
	await registrar(req, depois, 'A', paraLog(antes, { motivo: '' }), paraLog(depois, { motivo }), depois.titulo);
	return { avisados: await avisar(req, depois, 'cancelar', motivo) };
}

/** Exclui as pendências abertas que o outro lado ainda não respondeu, todas ou nenhuma. As mensagens e os anexos saem junto. */
async function excluir(req, codigos) {
	const ids = [...new Set((Array.isArray(codigos) ? codigos : [codigos]).map(Number).filter((x) => x > 0))].sort((x, y) => x - y);
	if (!ids.length) throw new ErroPendencia(422, 'Escolha as pendências.');
	const lado = regras.ladoDe(req);
	const linhas = await b.emTransacao(null, async (t) => {
		const l = [];
		for (const id of ids) l.push(await consulta.lerLinha(req, id, t));
		const motivo = (p) => (p.lado !== lado ? `foi aberta ${p.lado === 'CONTADOR' ? 'pelo contador' : 'pela empresa'}` : p.situacao === 'CONCLUIDA' || p.situacao === 'CANCELADA' ? `${JA[p.situacao]} e fica no histórico` : n(p.respostas) ? 'já foi respondida. Cancele em vez de excluir' : '');
		const presas = l.filter(motivo);
		if (presas.length) throw new ErroPendencia(409, `Nenhuma pendência foi excluída:<br>${presas.map((p) => `${p.titulo} (${n(p.codigo)}): ${motivo(p)}.`).join('<br>')}`, { impedem: presas.map((p) => n(p.codigo)) });
		await b.executar(`DELETE FROM ${PRI()}.contador_pendencia WHERE ID IN (:ids)`, { ids }, t);
		return l;
	}).catch(semEstrutura);
	for (const p of linhas) await registrar(req, p, 'E', paraLog(p), null, p.titulo);
	return { excluidas: linhas.length };
}

module.exports = { ...consulta, abrir, responder, alterar, concluir, reabrir, cancelar, excluir, regras, ErroPendencia };
