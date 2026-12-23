const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../../databases/sq_financeiro');
const bancoEmpresa = require('../../../utils/banco_empresa');
const boletoUtil = require('../remessa_pagamento/boleto');
const textoBoleto = require('./texto_boleto');

/*
 * Dados de apoio da cobrança (Financeiro > Recebimentos > Cobranças): empresa (beneficiário), cliente (pagador, com o
 * endereço de cobrança quando houver, como o desktop), tipo de recebimento e conta, e a montagem da 2ª via do boleto.
 * Nunca devolve credenciais do tipo de recebimento (tip_rece tem chaves das APIs dos bancos): só as colunas listadas.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements) => db_financeiro.query(sql, { type: QueryTypes.SELECT, replacements });
const n = (v) => Number(v) || 0;
const t = (v) => String(v === undefined || v === null ? '' : v).trim();
const dataIso = (d) => {
	if (!d) return null;
	const s = d instanceof Date ? (isNaN(d) ? '' : d.toISOString().slice(0, 10)) : String(d).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(s) && s > '1900-01-01' ? s : null;
};
const mapa = (lista, chave = 'codigo') => new Map(lista.map((x) => [n(x[chave]), x]));
const ids = (titulos, campo) => [...new Set(titulos.map((x) => n(x[campo])).filter((v) => v > 0))];

async function empresas(filiais) {
	if (!filiais.length) return new Map();
	return mapa(await consultar(`SELECT FILIAL codigo, TRIM(RAZAO_SOCIAL) razao_social, TRIM(NOME_FANTASIA) nome_fantasia, TRIM(NOME_REDUZ) nome_reduz,
		TRIM(CNPJ) cnpj, TRIM(ENDERECO) endereco, TRIM(NUMERO) numero, TRIM(COMPLEMENTO) complemento, TRIM(BAIRRO) bairro, TRIM(CIDADE) cidade,
		TRIM(ESTADO) estado, TRIM(CEP) cep, TRIM(TELEFONE) telefone, TRIM(EMAIL) email
		FROM ${PRI()}.empresas WHERE FILIAL IN (:l)`, { l: filiais }));
}

/** Clientes com o endereço de cobrança (ENDERECO_C) quando preenchido; senão o principal. */
async function clientes(codigos) {
	if (!codigos.length) return new Map();
	const linhas = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(APELIDO) apelido, TRIM(CPF) cpf, TRIM(RG) rg, TRIM(EMAIL) email, TRIM(EMAIL_C) email_c,
		TRIM(CELULAR) celular, TRIM(TELEFONE_COM) telefone_com, TRIM(TELEFONE_RES) telefone_res,
		TRIM(ENDERECO) endereco, TRIM(NUMERO) numero, TRIM(COMPLEMENTO) complemento, TRIM(BAIRRO) bairro, TRIM(CIDADE) cidade, TRIM(ESTADO) estado, TRIM(CEP) cep,
		TRIM(ENDERECO_C) endereco_c, TRIM(NUMERO_C) numero_c, TRIM(COMPLEMENTO_C) complemento_c, TRIM(BAIRRO_C) bairro_c, TRIM(CIDADE_C) cidade_c,
		TRIM(ESTADO_C) estado_c, TRIM(CEP_C) cep_c
		FROM ${PUB()}.cad_clie WHERE CODIGO IN (:l)`, { l: codigos });
	return mapa(linhas.map((c) => {
		const cob = !!t(c.endereco_c);
		const e = (campo) => (cob ? c[`${campo}_c`] : c[campo]);
		return {
			...c,
			// E-mail de cobrança (desktop: EMAIL_C quando tem @, senão EMAIL)
			email_cobranca: t(c.email_c).includes('@') ? t(c.email_c) : t(c.email),
			endereco_cobranca: {
				logradouro: t(e('endereco')), numero: t(e('numero')), complemento: t(e('complemento')), bairro: t(e('bairro')),
				cidade: t(e('cidade')), estado: t(e('estado')), cep: t(e('cep')),
			},
		};
	}));
}

/** Tipos de recebimento (só as colunas de impressão do boleto) com a conta. */
async function tiposRecebimento(codigos) {
	if (!codigos.length) return new Map();
	return mapa(await consultar(`SELECT T.CODIGO codigo, T.FILIAL filial, TRIM(T.NOME) nome, T.JUROS juros, T.MULTA multa, T.TIPO_JUROS tipo_juros,
		TRIM(T.CEDENTE) cedente, TRIM(T.LOCAL_PGTO) local_pgto, T.ACEITE aceite, TRIM(T.CODIGOCARTEIRA) carteira_tipo, T.QUEM_NOSSONUM quem_nossonum,
		CAST(T.DEMONSTRATIVO AS CHAR) demonstrativo, CAST(T.INSTRUCOES_CAIXA AS CHAR) instrucoes_caixa, T.DIAS_PROTESTO dias_protesto,
		TRIM(C.BANCO) banco, TRIM(C.AGENCIA) agencia, TRIM(C.CONTA) conta, TRIM(C.CODIGOCARTEIRA) carteira_conta, TRIM(C.CODIGOCONVENIO) convenio,
		TRIM(T.TIPO_COBR) tipo_cobr, T.TIPO_IMPR tipo_impr, T.TIPO_IMPRESSAO_ACBR tipo_impressao_acbr, T.ORDEM_PROD ordem_prod, T.CONFIGURACAO configuracao
		FROM ${FIN()}.tip_rece T LEFT JOIN ${FIN()}.ct_mvto C ON C.CODIGO = T.CONTA WHERE T.CODIGO IN (:l)`, { l: codigos }));
}

/** Empresa, cliente, tipo de recebimento e texto livre do boleto de uma lista de títulos (linhas do model ContasReceber, raw). */
async function apoio(titulos) {
	const [emp, cli, tip] = await Promise.all([empresas(ids(titulos, 'filial')), clientes(ids(titulos, 'cliente')), tiposRecebimento(ids(titulos, 'tipo_recebimento'))]);
	// Texto livre do tipo de recebimento: uma falha nele nunca impede a emissão do boleto
	const textos = await textoBoleto.dosTitulos(titulos, tip).catch((erro) => { console.log(erro); return new Map(); });
	return { empresas: emp, clientes: cli, tipos: tip, textos };
}

const juntar = (partes, sep = ', ') => partes.map(t).filter(Boolean).join(sep);
const enderecoTexto = (e) => juntar([juntar([e.logradouro || e.endereco, e.numero]), e.complemento, e.bairro, juntar([e.cidade, e.estado], '/'), e.cep ? `CEP ${e.cep}` : ''], ' - ');

/** Instruções do boleto como o desktop: as gravadas no título ou, sem elas, as do tipo de recebimento + juros e multa. */
function instrucoes(titulo, tipo) {
	const gravadas = t(titulo.instrucoes_boleto);
	if (gravadas) return gravadas;
	const linhas = [];
	if (tipo) {
		if (n(tipo.multa) > 0) linhas.push(`Após o vencimento cobrar multa de ${String(n(tipo.multa)).replace('.', ',')}%.`);
		if (n(tipo.juros) > 0) linhas.push(`Após o vencimento cobrar juros de ${String(n(tipo.juros)).replace('.', ',')}% ao dia.`);
		if (n(tipo.dias_protesto) > 0) linhas.push(`Protestar após ${n(tipo.dias_protesto)} dias do vencimento.`);
		[tipo.instrucoes_caixa, tipo.demonstrativo].map(t).filter(Boolean).forEach((x) => linhas.push(x));
	}
	return linhas.join('\n');
}

/**
 * Motivo para não emitir a 2ª via (null quando pode): sem linha digitável válida ou título já recebido.
 * O boleto precisa ter sido gerado pelo SAX desktop (que calcula o nosso número e registra no banco).
 */
function motivoSemBoleto(titulo) {
	if (n(titulo.valor_pago) > 0 || dataIso(titulo.data_pagamento)) return 'o título já foi recebido';
	const linha = t(titulo.linha_digitavel).replace(/\D/g, '');
	if (!linha) return 'o boleto ainda não foi gerado (gere pelo MaestriaTech desktop, em Recebimentos > Cobranças)';
	try {
		boletoUtil.linhaDigitavelParaCodigoBarras(linha);
	} catch (erro) {
		return `a linha digitável gravada não é válida (${erro.message})`;
	}
	return null;
}

/**
 * "Agência/Código do beneficiário" e carteira impressos no boleto. Nos bancos do CNAB 400 (Bradesco e Sicredi) o formato
 * é o do manual do banco; com o cadastro incompleto (ou nos outros bancos), agência / cedente como sempre.
 */
function camposDoBanco(tipo) {
	if (!tipo) return { agencia: '', carteira: '' };
	const r = { agencia: juntar([tipo.agencia, t(tipo.cedente) || tipo.conta], ' / '), carteira: t(tipo.carteira_conta || tipo.carteira_tipo) };
	try {
		const perfil = require('../cobranca_bancaria/bancos').perfil(tipo.banco);
		if (!perfil.cnab400) return r;
		const conta = { conta: { agencia: tipo.agencia, numero: tipo.conta }, numero_cliente: tipo.cedente };
		return { agencia: perfil.campoBeneficiario(conta), carteira: perfil.carteiraImpressa(tipo.carteira_tipo || tipo.carteira_conta) };
	} catch (e) {
		return r;
	}
}

/** Monta os dados da 2ª via de um título (o motivo de bloqueio vem de motivoSemBoleto). */
function montarBoleto(titulo, apoioDados) {
	const linha = t(titulo.linha_digitavel).replace(/\D/g, '');
	const { codigoBarras } = boletoUtil.linhaDigitavelParaCodigoBarras(linha);
	const doCodigo = boletoUtil.dadosDoCodigoBarras(codigoBarras, new Date(`${dataIso(titulo.vencimento) || new Date().toISOString().slice(0, 10)}T12:00:00Z`));
	const emp = apoioDados.empresas.get(n(titulo.filial)) || {};
	const cli = apoioDados.clientes.get(n(titulo.cliente)) || {};
	const tipo = apoioDados.tipos.get(n(titulo.tipo_recebimento)) || null;
	const impresso = camposDoBanco(tipo);
	return {
		codigo: n(titulo.codigo),
		linha_digitavel: linha,
		codigo_barras: codigoBarras,
		// Valor e vencimento do código de barras (o que o banco registrou); sem valor no código, o do título
		valor: n(doCodigo.valor) > 0 ? doCodigo.valor : n(titulo.valor),
		vencimento: doCodigo.vencimento || dataIso(titulo.vencimento),
		vencimento_titulo: dataIso(titulo.vencimento),
		valor_titulo: n(titulo.valor),
		nosso_numero: t(titulo.num_bloqueto),
		documento: t(titulo.documento),
		data_documento: dataIso(titulo.data_lancamento),
		data_processamento: new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }),
		especie_documento: 'DM',
		aceite: t(tipo && tipo.aceite) === 'S' ? 'S' : 'N',
		carteira: impresso.carteira,
		local_pagamento: t(tipo && tipo.local_pgto),
		agencia_codigo: impresso.agencia,
		instrucoes: instrucoes(titulo, tipo),
		texto_livre: ((apoioDados.textos && apoioDados.textos.get(n(titulo.codigo))) || { linhas: [] }).linhas,
		beneficiario: {
			nome: t(emp.razao_social) || t(emp.nome_fantasia) || t(emp.nome_reduz),
			documento: t(emp.cnpj),
			endereco: enderecoTexto(emp),
		},
		pagador: {
			nome: t(cli.nome) || t(cli.apelido),
			documento: t(cli.cpf),
			endereco: cli.endereco_cobranca ? enderecoTexto(cli.endereco_cobranca) : '',
		},
	};
}

module.exports = { apoio, empresas, clientes, tiposRecebimento, montarBoleto, motivoSemBoleto, instrucoes, enderecoTexto, dataIso };
