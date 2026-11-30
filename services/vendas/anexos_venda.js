const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Anexos do orçamento/pedido de venda nas tabelas do SAX desktop (u_dm_anexo.pas, TFrmCadastroAnexo.CreatePedido):
 *   principal.anexo         ID, DESCRICAO (50), TIPO_ARQUIVO ('.PDF', '.JPG', '.DOC'...), ARQUIVO (longblob), DATA_CADASTRO, DATA_ALTERACAO
 *   principal.anexo_pedido  ID, PEDIDO_ID (cad_orca.CODIGO, ON DELETE CASCADE), ANEXO_ID (anexo.ID, ON DELETE CASCADE)
 * O desktop abre PDF, JPG e DOC/DOCX; a web aceita também PNG e planilhas (o desktop lista, mas só abre os dele).
 *
 * Anexo obrigatório para finalizar (uFuncoesGenericasOrcamento.pas 848): parametros.OBRIGATORIO_ANEXO_PEDIDO = 'S' e o
 * tipo de pedido do orçamento com OBRIGATORIO_ANEXO_PEDIDO = 'S' exigem pelo menos um anexo para virar pedido.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const consultar = (sql, replacements = {}, transaction = null) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });

const LIMITE_POR_ENVIO = 5;
const LIMITE_POR_REGISTRO = 20;
const MAX_ARQUIVO = 10 * 1024 * 1024;
const TAMANHO_DESCRICAO = 50;
// Extensão → TIPO_ARQUIVO gravado (o desktop grava a extensão em maiúsculas, com o ponto)
const TIPOS = {
	pdf: '.PDF', jpg: '.JPG', jpeg: '.JPG', png: '.PNG', doc: '.DOC', docx: '.DOCX', xls: '.XLS', xlsx: '.XLSX', txt: '.TXT',
};
const MIMES = {
	'.PDF': 'application/pdf', '.JPG': 'image/jpeg', '.PNG': 'image/png', '.DOC': 'application/msword',
	'.DOCX': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.XLS': 'application/vnd.ms-excel',
	'.XLSX': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.TXT': 'text/plain',
};

const texto = (v) => String(v ?? '').replace(/\0/g, '').trim();

/** Tamanho máximo do arquivo: 10 MB, ou menos quando o MySQL aceita pacotes menores (o INSERT leva o arquivo em hexadecimal). */
function tamanhoMaximo(maxPacote) {
	const pacote = Number(maxPacote) || 0;
	if (!pacote) return MAX_ARQUIVO;
	return Math.max(256 * 1024, Math.min(MAX_ARQUIVO, Math.floor((pacote - 128 * 1024) / 2.1)));
}

const mb = (bytes) => `${(bytes / (1024 * 1024)).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;

/**
 * Arquivos do corpo: [{ nome, descricao?, conteudo (base64 ou data URL) }]. `existentes` = quantos o registro já tem.
 * Devolve { erros, arquivos: [{ descricao, tipo, tamanho, conteudo: Buffer }] }.
 */
function lerArquivos(lista, { existentes = 0, maxBytes = MAX_ARQUIVO } = {}) {
	const erros = [];
	const arquivos = [];
	const brutos = Array.isArray(lista) ? lista : [];
	if (!brutos.length) erros.push('Escolha pelo menos um arquivo.');
	if (brutos.length > LIMITE_POR_ENVIO) erros.push(`Envie até ${LIMITE_POR_ENVIO} arquivos de cada vez.`);
	if (existentes + brutos.length > LIMITE_POR_REGISTRO) erros.push(`Cada registro aceita até ${LIMITE_POR_REGISTRO} anexos (já tem ${existentes}).`);
	if (erros.length) return { erros, arquivos };
	for (const a of brutos) {
		const nome = texto(a && a.nome).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 150) || 'anexo';
		const ext = ((nome.match(/\.([a-z0-9]{1,5})$/i) || [])[1] || '').toLowerCase();
		const tipo = TIPOS[ext];
		if (!tipo) { erros.push(`O arquivo ${nome} não é de um tipo aceito (PDF, JPG, PNG, Word, Excel ou texto).`); continue; }
		let conteudo = null;
		try { conteudo = Buffer.from(String((a && a.conteudo) || '').replace(/^data:[^,]*,/, ''), 'base64'); } catch (e) { conteudo = null; }
		if (!conteudo || !conteudo.length) { erros.push(`O arquivo ${nome} está vazio.`); continue; }
		if (conteudo.length > maxBytes) { erros.push(`O arquivo ${nome} tem ${mb(conteudo.length)}; o limite é ${mb(maxBytes)}.`); continue; }
		// Descrição do desktop (50 caracteres): a informada ou o nome sem a extensão
		const descricao = (texto(a && a.descricao) || nome.replace(/\.[a-z0-9]{1,5}$/i, '')).slice(0, TAMANHO_DESCRICAO);
		arquivos.push({ descricao, tipo, tamanho: conteudo.length, conteudo });
	}
	return { erros, arquivos };
}

/** Tipo de conteúdo pelo começo do arquivo (o desktop grava a extensão) e nome para baixar. */
function mimeDe(tipo, inicio) {
	const buf = inicio ? Buffer.from(inicio) : null;
	if (buf && buf.length >= 4) {
		if (buf.slice(0, 4).toString() === '%PDF') return 'application/pdf';
		if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
		if (buf.slice(1, 4).toString() === 'PNG') return 'image/png';
	}
	return MIMES[String(tipo || '').trim().toUpperCase()] || 'application/octet-stream';
}

function nomeArquivo(descricao, tipo) {
	const ext = String(tipo || '').trim().toLowerCase().replace(/^\.?/, '.');
	const base = texto(descricao).replace(/[\\/:*?"<>|\r\n]/g, '_') || 'anexo';
	return ext.length > 1 && !base.toLowerCase().endsWith(ext) ? `${base}${ext}` : base;
}

async function maxPacote() {
	try {
		const [r] = await consultar('SELECT @@max_allowed_packet AS m');
		return Number(r && r.m) || 0;
	} catch (e) { return 0; }
}

/** Anexos do registro, sem o conteúdo. */
async function listar(codigo, transaction = null) {
	const linhas = await consultar(`
		SELECT a.ID id, TRIM(a.DESCRICAO) descricao, TRIM(a.TIPO_ARQUIVO) tipo, LENGTH(a.ARQUIVO) tamanho,
		       IF(a.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(a.DATA_CADASTRO, '%Y-%m-%d'), NULL) data_cadastro
		  FROM ${PRI()}.anexo_pedido v JOIN ${PRI()}.anexo a ON a.ID = v.ANEXO_ID
		 WHERE v.PEDIDO_ID = :codigo ORDER BY a.ID`, { codigo }, transaction);
	return linhas.map((l) => ({
		id: Number(l.id), descricao: l.descricao || `Anexo ${l.id}`, tipo: l.tipo || '', tamanho: Number(l.tamanho) || 0,
		data_cadastro: l.data_cadastro, nome_arquivo: nomeArquivo(l.descricao || `anexo-${l.id}`, l.tipo),
	}));
}

/** Quantidade de anexos de cada registro: Map(codigo → n). */
async function contar(codigos, transaction = null) {
	const lista = [...new Set((codigos || []).map(Number).filter((c) => c > 0))];
	if (!lista.length) return new Map();
	const linhas = await consultar(`SELECT PEDIDO_ID c, COUNT(*) n FROM ${PRI()}.anexo_pedido WHERE PEDIDO_ID IN (:lista) GROUP BY PEDIDO_ID`, { lista }, transaction);
	return new Map(linhas.map((l) => [Number(l.c), Number(l.n)]));
}

/** O tipo de pedido exige anexo para finalizar? { exige, tipo_nome } (o parâmetro do sistema e o tipo de pedido, como o desktop). */
async function exigeAnexo(tipoPedido, transaction = null) {
	const tipo = Number(tipoPedido) || 0;
	if (!tipo) return { exige: false };
	const [par] = await consultar(`SELECT OBRIGATORIO_ANEXO_PEDIDO o FROM ${PRI()}.parametros LIMIT 1`, {}, transaction).catch(() => []);
	if (!par || String(par.o || '').toUpperCase() !== 'S') return { exige: false };
	const [tp] = await consultar(`SELECT TRIM(TIPO) nome, OBRIGATORIO_ANEXO_PEDIDO o FROM ${P()}_publico.tipos_pedidos WHERE CODIGO = :tipo`, { tipo }, transaction).catch(() => []);
	return { exige: !!tp && String(tp.o || '').toUpperCase() === 'S', tipo_nome: tp ? tp.nome : '' };
}

/**
 * Pendência do Finalizar: lista com a mensagem quando o tipo de pedido exige anexo e o registro não tem (codigo 0 =
 * orçamento novo, ainda sem anexos). Vai para a lista "Corrija antes de finalizar".
 */
async function pendenciaFinalizar({ codigo = 0, tipoPedido, transaction = null }) {
	const regra = await exigeAnexo(tipoPedido, transaction);
	if (!regra.exige) return [];
	const n = codigo ? (await contar([codigo], transaction)).get(Number(codigo)) || 0 : 0;
	if (n > 0) return [];
	const nome = regra.tipo_nome ? `"${regra.tipo_nome}"` : String(tipoPedido);
	return [codigo
		? `O tipo de pedido ${nome} exige um arquivo anexado para finalizar: anexe em Mais ações > Anexos e finalize de novo.`
		: `O tipo de pedido ${nome} exige um arquivo anexado para finalizar: salve o orçamento, anexe o arquivo em Mais ações > Anexos e finalize.`];
}

module.exports = {
	LIMITE_POR_ENVIO, LIMITE_POR_REGISTRO, MAX_ARQUIVO, TIPOS,
	lerArquivos, tamanhoMaximo, mimeDe, nomeArquivo, maxPacote, listar, contar, exigeAnexo, pendenciaFinalizar,
};
