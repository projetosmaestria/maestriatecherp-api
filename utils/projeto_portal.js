const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const db = require('../databases/sq_publico');
const bancoEmpresa = require('./banco_empresa');

/*
 * Portal do cliente do projeto (gestão de projetos, etapa 7a; decisões em docs/projetos/gestao_projetos_decisoes.md).
 * Regras sem acesso ao banco (testadas em test/utils/projeto_portal.test.js) e a conferência das tabelas
 * (scripts_banco/script_projetos_portal.sql). Usado por controllers/geral/projeto_portal.js (equipe: gerar, enviar,
 * renovar e revogar os links), controllers/geral/projeto_portal_publico.js (página do cliente, sem login),
 * controllers/geral/projeto_tarefa.js e projeto_tarefa_comentario.js (campos da tarefa e do comentário).
 *
 *   validade do link: padrão 90 dias, até 365, renovável; encerra 30 dias depois do fim real do projeto (concluído)
 *   ou de quando a API viu o projeto inativo (cancelado) — o cadastro não guarda a data da inativação
 *   aprovação: a tarefa com "Pede aprovação do cliente" em revisão (R) e sem resposta nesta revisão mostra Aprovar e
 *   Pedir ajuste; ao voltar para revisão a resposta anterior é limpa (fica na linha do tempo)
 */

const VALIDADE_PADRAO = 90;
const VALIDADE_MAX = 365;
const DIAS_APOS_FIM = 30;
const MAX_ARQUIVOS = 5;
const MAX_TEXTO = 5000;
const MAX_MOTIVO = 1000;
const EMAIL_VALIDO = /^[^\s@;,<>"]+@[^\s@;,<>"]+\.[^\s@;,<>"]+$/;

// Situação da aprovação do cliente (coluna da grid e filtro avançado das tarefas)
const APROVACOES = [
	{ valor: 'P', texto: 'Aguardando o cliente' }, { valor: 'A', texto: 'Aprovada pelo cliente' },
	{ valor: 'J', texto: 'Ajuste pedido pelo cliente' }, { valor: 'N', texto: 'Ainda não enviada' },
];
const APROVACAO_NOME = Object.fromEntries(APROVACOES.map((a) => [a.valor, a.texto]));

/** Situação da aprovação em SQL (apelido da tarefa): '' sem pedido, P aguardando, A aprovada, J ajuste, N não enviada. */
const aprovacaoSql = (t = 't') => `(CASE WHEN IFNULL(${t}.PEDE_APROVACAO, 'N') <> 'S' THEN ''
	WHEN ${t}.APROVACAO_SITUACAO = 'A' THEN 'A' WHEN ${t}.APROVACAO_SITUACAO = 'J' THEN 'J'
	WHEN ${t}.SITUACAO = 'R' THEN 'P' ELSE 'N' END)`;

/** Mesma regra em JS (tarefa com pede_aprovacao, aprovacao_situacao e situacao). */
function aprovacao(t) {
	if (!t || t.pede_aprovacao !== 'S') return '';
	if (t.aprovacao_situacao === 'A' || t.aprovacao_situacao === 'J') return t.aprovacao_situacao;
	return t.situacao === 'R' ? 'P' : 'N';
}

/** O cliente pode responder (aprovar ou pedir ajuste) agora? */
const podeResponder = (t) => aprovacao(t) === 'P';

// ------------------------------------------------------------------------------------------------
// Datas (hora de São Paulo, 'AAAA-MM-DD HH:MM:SS')
// ------------------------------------------------------------------------------------------------
const agora = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).replace('T', ' ');
const texto = (v) => {
	if (!v) return null;
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 19).replace('T', ' ');
	const s = String(v).slice(0, 19);
	return /^\d{4}-\d{2}-\d{2}/.test(s) && s > '1900-01-01' ? s : null;
};

/** Soma dias a 'AAAA-MM-DD[ HH:MM:SS]' (sem fuso: só o calendário). */
function somarDias(dataHora, dias) {
	const base = String(dataHora).slice(0, 10);
	const hora = String(dataHora).length > 10 ? String(dataHora).slice(10) : ' 23:59:59';
	const d = new Date(`${base}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + Number(dias));
	return `${d.toISOString().slice(0, 10)}${hora}`;
}

/** Dias de validade pedidos (padrão 90): número inteiro de 1 a 365, ou null se inválido. */
function diasValidade(v) {
	if (v === undefined || v === null || v === '') return VALIDADE_PADRAO;
	const n = Number(v);
	return Number.isInteger(n) && n >= 1 && n <= VALIDADE_MAX ? n : null;
}

/**
 * Até quando o link vale: a validade dele, limitada a 30 dias depois do fim real do projeto ou de quando o projeto
 * foi visto inativo. link: { expira_em, revogado_em, projeto_inativo_em }, projeto: { fim_real, ativo }.
 * Devolve { ativo, motivo: '' | 'revogado' | 'vencido' | 'encerrado', vale_ate }.
 */
function situacaoLink(link, projeto, momento = agora()) {
	const expira = texto(link.expira_em);
	let valeAte = expira;
	let encerrado = null;
	const fimReal = texto(projeto && projeto.fim_real);
	if (fimReal) encerrado = somarDias(fimReal.slice(0, 10), DIAS_APOS_FIM);
	const inativo = texto(link.projeto_inativo_em);
	if (projeto && projeto.ativo === 'N' && inativo) {
		const x = somarDias(inativo, DIAS_APOS_FIM);
		if (!encerrado || x < encerrado) encerrado = x;
	}
	if (encerrado && (!valeAte || encerrado < valeAte)) valeAte = encerrado;
	if (texto(link.revogado_em)) return { ativo: false, motivo: 'revogado', vale_ate: valeAte };
	if (!valeAte || valeAte <= momento) return { ativo: false, motivo: encerrado && valeAte === encerrado ? 'encerrado' : 'vencido', vale_ate: valeAte };
	return { ativo: true, motivo: '', vale_ate: valeAte };
}

// ------------------------------------------------------------------------------------------------
// Pessoa do link e textos
// ------------------------------------------------------------------------------------------------
const limpar = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Confere a pessoa do link: { nome, email, telefone, erros }. */
function lerPessoa(corpo = {}) {
	const erros = [];
	const nome = limpar(corpo.nome, 200);
	if (!nome || !/[\p{L}\p{N}]/u.test(nome)) erros.push('Informe o nome da pessoa do cliente que vai receber o link.');
	else if (nome.length > 120) erros.push('Nome: até 120 caracteres.');
	const email = limpar(corpo.email, 200);
	if (email && (!EMAIL_VALIDO.test(email) || email.length > 120)) erros.push('E-mail inválido.');
	const telefone = limpar(corpo.telefone, 40);
	if (telefone && (!/^[\d\s()+.-]{8,20}$/.test(telefone) || telefone.replace(/\D/g, '').length < 10)) erros.push('Telefone: use só números, com DDD.');
	return { nome: nome.slice(0, 120), email: email.slice(0, 120) || null, telefone: telefone.slice(0, 20) || null, erros };
}

/** Texto do comentário do cliente: { texto, erros } (texto ou arquivo obrigatório). */
function lerTexto(v, temArquivo, max = MAX_TEXTO) {
	const t = String(v ?? '').replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
	const erros = [];
	if (t.length > max) erros.push(`O texto passa de ${max.toLocaleString('pt-BR')} caracteres.`);
	if (!t && !temArquivo) erros.push('Escreva o comentário ou anexe um arquivo.');
	return { texto: t.slice(0, max), erros };
}

/** Chave opaca e estável de um registro (tarefa T, anexo A, comentário C) para a página de um link. */
function chave(hashLink, tipo, id) {
	return `${String(tipo).toLowerCase()}${crypto.createHash('sha256').update(`${hashLink}|${tipo}${Number(id)}`).digest('hex').slice(0, 20)}`;
}

/** Situação da tarefa como o cliente vê (sem "impedida" nem atraso): só a etapa. */
function situacaoCliente(s) {
	return { A: 'Planejada', E: 'Em andamento', I: 'Em andamento', R: 'Em revisão', C: 'Concluída' }[s] || '';
}

// ------------------------------------------------------------------------------------------------
// Tabelas (scripts_banco/script_projetos_portal.sql): cache de 5 min por empresa
// ------------------------------------------------------------------------------------------------
const PUB = () => bancoEmpresa.banco('publico');
const cacheTabelas = bancoEmpresa.porEmpresa(() => ({ existe: false, em: 0 }));
async function disponivel() {
	const cache = cacheTabelas();
	if (cache.em && Date.now() - cache.em < 300000) return cache.existe;
	try {
		const esquema = String(PUB()).replace(/[^\w]/g, '');
		const [l] = await db.query(`SELECT
			(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${esquema}' AND TABLE_NAME IN ('projeto_portal_link', 'projeto_portal_acesso')) tabelas,
			(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${esquema}'
				AND ((TABLE_NAME = 'projeto_tarefa' AND COLUMN_NAME IN ('PEDE_APROVACAO', 'APROVACAO_SITUACAO', 'APROVACAO_EM', 'APROVACAO_LINK_ID', 'APROVACAO_PESSOA'))
				  OR (TABLE_NAME = 'projeto_registro' AND COLUMN_NAME IN ('VISIVEL_CLIENTE', 'PORTAL_LINK_ID', 'AUTOR_EXTERNO')))) colunas`, { type: QueryTypes.SELECT });
		cache.existe = Number(l && l.tabelas) === 2 && Number(l && l.colunas) === 8;
		cache.em = Date.now();
	} catch (erro) {
		console.error('[Portal do cliente] Falha ao conferir as tabelas:', erro && erro.message);
		return false;
	}
	return cache.existe;
}

module.exports = {
	VALIDADE_PADRAO, VALIDADE_MAX, DIAS_APOS_FIM, MAX_ARQUIVOS, MAX_TEXTO, MAX_MOTIVO, EMAIL_VALIDO, APROVACOES, APROVACAO_NOME,
	aprovacaoSql, aprovacao, podeResponder, agora, somarDias, diasValidade, situacaoLink, lerPessoa, lerTexto, limpar, chave,
	situacaoCliente, disponivel,
	_interno: { esquecerTabelas: () => { cacheTabelas().em = 0; } },
};
