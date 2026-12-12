const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * SPED Fiscal: histórico das gerações (tabela sped_geracao do banco principal, scripts_banco/script_sped_geracao.sql;
 * decisão 4 da etapa 2). Serviço sem rota nesta parte (2a): a tela e a gravação do arquivo em disco entram na 2c.
 *
 * Situações: P processando, C concluída, E erro, T transmitida.
 */

const PRI = bancoEmpresa.banco('principal');
const SITUACOES = { P: 'Processando', C: 'Concluída', E: 'Erro', T: 'Transmitida' };

const doisDig = (n) => String(n).padStart(2, '0');
function agora() {
	const d = new Date();
	return `${d.getFullYear()}-${doisDig(d.getMonth() + 1)}-${doisDig(d.getDate())} ${doisDig(d.getHours())}:${doisDig(d.getMinutes())}:${doisDig(d.getSeconds())}`;
}

const sha256 = (conteudo) => crypto.createHash('sha256').update(conteudo).digest('hex');

function json(valor) {
	if (valor === null || valor === undefined) return null;
	return typeof valor === 'string' ? valor : JSON.stringify(valor);
}

function lerJson(texto) {
	if (!texto) return null;
	try { return JSON.parse(texto); } catch (e) { return null; }
}

function formatar(l) {
	if (!l) return null;
	return { ...l, OPCOES: lerJson(l.OPCOES), TOTAIS: lerJson(l.TOTAIS), SITUACAO_DESCRICAO: SITUACOES[l.SITUACAO] || l.SITUACAO };
}

/** Abre a geração (situação P). d = { filial, ano, mes, dtIni, dtFin, finalidade, perfil, codVer, opcoes, usuario, idOriginal } */
async function criar(d, transaction) {
	if (!['0', '1'].includes(String(d.finalidade ?? '0'))) throw new Error('Finalidade inválida (0 original, 1 substituto).');
	if (String(d.finalidade) === '1' && !d.idOriginal) throw new Error('O arquivo substituto precisa da geração original.');
	const [id] = await principal.query(`INSERT INTO ${PRI}.sped_geracao
		(FILIAL, ANO, MES, DT_INI, DT_FIN, FINALIDADE, PERFIL, COD_VER, OPCOES, LIG_ID_USUARIO, DATA_INICIO, SITUACAO, ID_GERACAO_ORIGINAL)
		VALUES (:filial, :ano, :mes, :dtIni, :dtFin, :finalidade, :perfil, :codVer, :opcoes, :usuario, :agora, 'P', :idOriginal)`, {
		replacements: {
			filial: Number(d.filial), ano: Number(d.ano), mes: Number(d.mes), dtIni: d.dtIni, dtFin: d.dtFin, finalidade: String(d.finalidade ?? '0'),
			perfil: String(d.perfil || 'A'), codVer: d.codVer, opcoes: json(d.opcoes || {}), usuario: Number(d.usuario) || null, agora: agora(),
			idOriginal: d.idOriginal ? Number(d.idOriginal) : null,
		},
		type: QueryTypes.INSERT, transaction,
	});
	return id;
}

/** Conclui (situação C) com o arquivo gravado. r = { arquivo, nomeArquivo, conteudo (Buffer) ou tamanho+sha256, qtdLinhas, totais, mensagem } */
async function concluir(id, r, transaction) {
	const tamanho = r.conteudo ? r.conteudo.length : (r.tamanho ?? null);
	const hash = r.conteudo ? sha256(r.conteudo) : (r.sha256 || null);
	await principal.query(`UPDATE ${PRI}.sped_geracao SET SITUACAO = 'C', DATA_FIM = :agora, ARQUIVO = :arquivo, NOME_ARQUIVO = :nome,
		TAMANHO_ARQUIVO = :tamanho, SHA256 = :hash, QTD_LINHAS = :qtdLinhas, TOTAIS = :totais, MENSAGEM_ERRO = :mensagem
		WHERE ID = :id AND SITUACAO = 'P'`, {
		replacements: { id: Number(id), agora: agora(), arquivo: r.arquivo || null, nome: r.nomeArquivo || null, tamanho, hash,
			qtdLinhas: r.qtdLinhas ?? null, totais: json(r.totais), mensagem: r.mensagem || null },
		type: QueryTypes.UPDATE, transaction,
	});
}

/** Encerra com erro (situação E). */
async function falhar(id, mensagem, transaction) {
	await principal.query(`UPDATE ${PRI}.sped_geracao SET SITUACAO = 'E', DATA_FIM = :agora, MENSAGEM_ERRO = :mensagem WHERE ID = :id AND SITUACAO = 'P'`, {
		replacements: { id: Number(id), agora: agora(), mensagem: String(mensagem || 'Erro na geração.').slice(0, 60000) },
		type: QueryTypes.UPDATE, transaction,
	});
}

async function ler(id) {
	const [l] = await principal.query(`SELECT * FROM ${PRI}.sped_geracao WHERE ID = :id`, { replacements: { id: Number(id) }, type: QueryTypes.SELECT });
	return formatar(l);
}

/** Gerações da empresa (e do período, se informado), das mais novas para as mais antigas. */
async function listar({ filial, ano, mes, limite = 50 } = {}) {
	const filtros = ['FILIAL = :filial'];
	if (ano) filtros.push('ANO = :ano');
	if (mes) filtros.push('MES = :mes');
	const linhas = await principal.query(`SELECT ID, FILIAL, ANO, MES, DT_INI, DT_FIN, FINALIDADE, PERFIL, COD_VER, LIG_ID_USUARIO, DATA_INICIO, DATA_FIM,
		DATA_TRANSMISSAO, RECIBO, SITUACAO, NOME_ARQUIVO, TAMANHO_ARQUIVO, SHA256, QTD_LINHAS, ID_GERACAO_ORIGINAL
		FROM ${PRI}.sped_geracao WHERE ${filtros.join(' AND ')} ORDER BY ID DESC LIMIT :limite`, {
		replacements: { filial: Number(filial), ano: Number(ano) || null, mes: Number(mes) || null, limite: Math.min(Math.max(Number(limite) || 50, 1), 500) },
		type: QueryTypes.SELECT,
	});
	return linhas.map(formatar);
}

module.exports = { criar, concluir, falhar, ler, listar, sha256, SITUACOES };
