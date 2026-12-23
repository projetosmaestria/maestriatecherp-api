const b = require('./baixa/banco');
const cheques = require('./cheque_recebido/rgbsys');
const bancoEmpresa = require('../../utils/banco_empresa');
const { limpar } = require('../../utils/documentos');

/*
 * Exportação de títulos a receber no layout RGBsys (desktop: FINANCEIRO/u_LayoutDuplicatasRGBsys.pas, menu
 * "Exportação > Layout RGBsys" da consulta de recebimentos, permissão 102.27).
 *
 * Arquivo DP<ddmmaa>.txt em Windows-1252 com quebra CRLF: a mensagem da empresa (MSG_EXPORTACAO_DUPLICATAS), quando não
 * está em branco, e duas linhas por título: "1" com a duplicata (227 posições) e "2" com o cliente (315 posições).
 * PadLeft/PadRight, conversão e cabeçalho são os da exportação dos cheques (cheque_recebido/rgbsys.js).
 */

const { padLeft, padRight, LIMITE, CAMPO_LOG, ROTULO_LOG } = cheques;
const n = (v) => Number(v) || 0;
const t = (v) => String(v ?? '').trim();
const centavos = (v) => padLeft(String(Math.round(b.r2(v) * 100)), 15);
const ddmmaaaa = (v) => { const d = b.dataValida(v); return d ? `${d.slice(8, 10)}${d.slice(5, 7)}${d.slice(0, 4)}` : cheques.DATA_ZERO_DELPHI; };
const nomeArquivo = (iso) => `DP${iso.slice(8, 10)}${iso.slice(5, 7)}${iso.slice(2, 4)}.txt`;

/** Linha 1: a duplicata (227 posições). */
const linhaTitulo = (x) => '1' // 1 tipo da linha
	+ padRight(t(x.documento), 14) // 2-15 documento
	+ centavos(x.valor) // 16-30 valor
	+ centavos(x.desconto) // 31-45 desconto/abatimento
	+ ddmmaaaa(x.lancamento) // 46-53 cadastro
	+ ddmmaaaa(x.vencimento) // 54-61 vencimento
	+ 'N' // 62 confirma
	+ padRight(t(x.bloqueto), 12) // 63-74 nosso número
	+ padRight(t(x.empresa), 52) // 75-126 cedente
	+ padRight(String(x.codigo), 25) // 127-151 chave
	+ padRight(t(x.nota_numero), 14) // 152-165 fatura
	+ centavos(x.nota_total) // 166-180 valor da fatura
	+ padRight(t(x.nota_chave), 44) // 181-224 chave da NF-e
	+ padRight(t(x.nota_serie), 3); // 225-227 série

/** Linha 2: o cliente (315 posições). Sem endereço, vale o de cobrança. */
function linhaCliente(x) {
	const e = t(x.endereco) || t(x.cidade) ? { endereco: x.endereco, bairro: x.bairro, cep: x.cep, cidade: x.cidade, uf: x.uf }
		: { endereco: x.endereco_c, bairro: x.bairro_c, cep: x.cep_c, cidade: x.cidade_c, uf: x.uf_c };
	return '2'
		+ padRight(t(x.apelido), 20) + padRight(t(x.nome), 40) + padRight(limpar(x.cpf), 14) + padRight(t(x.rg), 8)
		+ padRight(t(e.endereco), 70) + padRight(t(e.bairro), 20) + padLeft(t(e.cep).replace(/\D/g, ''), 8) + padRight(t(e.cidade), 20) + padRight(t(e.uf), 2)
		+ ' '.repeat(10 + 30 + 14 + 8) // contato, fone, fax e ingresso, em branco como no desktop
		+ padRight(t(x.email), 50);
}

function arquivo(cabecalho, titulos) {
	const linhas = t(cabecalho) ? [String(cabecalho).replace(/[\r\n]+/g, ' ')] : [];
	titulos.forEach((x) => linhas.push(linhaTitulo(x), linhaCliente(x)));
	return cheques.paraWindows1252(linhas.map((l) => `${l}\r\n`).join(''));
}

/** Exportações anteriores pelo SAX Web (auditoria): Map(codigo → { data_hora, usuario, arquivo }) da última. */
async function exportadosAntes(codigos) {
	const linhas = await b.consultar(`SELECT REGISTRO_ID AS registro, DATE_FORMAT(DATA_HORA, '%Y-%m-%d %H:%i:%s') AS data_hora, TRIM(APELIDO) AS usuario, ALTERACOES AS alteracoes
		FROM ${bancoEmpresa.banco('xlog')}.log_alteracao WHERE TABELA = 'ct_receb' AND REGISTRO_ID IN (:registros) AND ACAO = 'A' AND ALTERACOES LIKE :campo ORDER BY ID`,
	{ registros: codigos.map(String), campo: `%"campo":"${CAMPO_LOG}"%` });
	const mapa = new Map();
	for (const l of linhas) {
		let nome = '';
		try { nome = (JSON.parse(l.alteracoes || '[]').find((a) => a.campo === CAMPO_LOG) || {}).para || ''; } catch (e) { nome = ''; }
		mapa.set(n(l.registro), { data_hora: l.data_hora, usuario: l.usuario || '', arquivo: nome });
	}
	return mapa;
}

/** `codigos`: títulos já conferidos pela visibilidade, na ordem da seleção. Com `gerar`, também { conteudo }. */
async function preparar(codigos, { gerar = false } = {}) {
	const [linhas, antes] = await Promise.all([
		b.consultar(`SELECT x.CODIGO AS codigo, x.FILIAL AS filial, x.DOCUMENTO AS documento, x.VALOR AS valor, x.DESCONTO AS desconto, x.DATA_LANCAMENTO AS lancamento, x.VENCIMENTO AS vencimento, x.NUM_BLOQUETO AS bloqueto,
				e.NOME_FANTASIA AS empresa, f.NUMERO_NF AS nota_numero, f.TOTAL_NF AS nota_total, f.CHAVE_NFE AS nota_chave, s.SERIE AS nota_serie, c.NOME AS nome, c.APELIDO AS apelido, c.CPF AS cpf, c.RG AS rg, c.EMAIL AS email,
				c.ENDERECO AS endereco, c.BAIRRO AS bairro, c.CEP AS cep, c.CIDADE AS cidade, c.ESTADO AS uf, c.ENDERECO_C AS endereco_c, c.BAIRRO_C AS bairro_c, c.CEP_C AS cep_c, c.CIDADE_C AS cidade_c, c.ESTADO_C AS uf_c
			FROM ${b.FIN()}.ct_receb x LEFT JOIN ${b.PRI()}.empresas e ON e.FILIAL = x.FILIAL LEFT JOIN ${b.PUB()}.cad_clie c ON c.CODIGO = x.CLIENTE AND x.CLIENTE > 0
			LEFT JOIN ${b.PRI()}.cad_nf f ON f.CODIGO = x.CHAVE_MVTO AND x.CHAVE_MVTO > 0 LEFT JOIN ${b.PRI()}.series s ON s.CODIGO = f.SERIE AND s.FILIAL = f.FILIAL
			WHERE x.CODIGO IN (:codigos)`, { codigos }),
		exportadosAntes(codigos),
	]);
	const mapa = new Map(linhas.map((x) => [n(x.codigo), x]));
	const titulos = codigos.map((c) => mapa.get(c)).filter(Boolean);
	const nome = nomeArquivo(b.agora().data);
	const r = {
		nome, quantidade: titulos.length, valor: b.r2(titulos.reduce((s, x) => s + n(x.valor), 0)), titulos,
		ja_exportados: titulos.filter((x) => antes.has(n(x.codigo))).map((x) => ({ codigo: n(x.codigo), documento: t(x.documento), ...antes.get(n(x.codigo)) })),
	};
	if (gerar) r.conteudo = arquivo(await cheques.cabecalho(titulos.map((x) => n(x.filial))), titulos);
	return r;
}

module.exports = { LIMITE, CAMPO_LOG, ROTULO_LOG, linhaTitulo, linhaCliente, arquivo, nomeArquivo, preparar };
