const { QueryTypes } = require('sequelize');
const nodemailer = require('nodemailer');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const unidades = require('../../services/estoque/unidades');
const estoque = require('../../services/estoque/movimento');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const acoesFaturamento = require('./faturamento_acoes');
const filtrosFaturamento = require('./faturamento_filtros');
const impostosXml = require('../../services/financeiro/faturamento_impostos_xml');

/*
 * Documentos e consultas fiscais do Gerenciador de faturamentos (etapa 2 da migração de VENDAS/ConsNF.pas), com as
 * permissões do desktop (033 - Gerenciador de faturamentos):
 *
 *   GET  /faturamentos/:id/documento/:tipo   dados dos impressos gerados em PDF pelo SAX Web (?verificar=1 só confere):
 *        faturamento (033.02)  nota sem documento fiscal eletrônico (ImprimirFatur / relatorioNotas80colunas.fr3)
 *        declaracao  (033.18)  Declaração de isenção de CSLL e PIS/Pasep (ImprimirDeclar, texto configurado na empresa)
 *        remessa     (033.02)  Formulário de remessa (formularioDeRemessa.fr3)
 *        envio       (033.02)  Declaração de conteúdo para envio (declaracaoDeEnvio.fr3, parâmetro DEFINICAO_KILO_GRAMA)
 *   POST /faturamentos/:id/impresso          033.02  marca a nota como impressa (IMPRESSO = 'S') e grava o log
 *   GET  /faturamentos/:id/email_faturamento 033.20  destinatários e envio anterior do faturamento não fiscal
 *   POST /faturamentos/:id/email_faturamento 033.20  envia o PDF do faturamento (gerado pelo SAX Web) por e-mail
 *   GET  /faturamentos/:id/tributos          033.19  tributos da nota e dos itens (só leitura)
 *   GET  /faturamentos/:id/espelho/tributos  033.35  tributos do faturamento espelho (cad_nf_espelho...), só leitura
 *   GET  /faturamentos/informacoes_fiscais   033.05  itens das notas dos filtros da listagem com NCM, CFOP, CST e impostos
 *   POST /faturamentos/impostos_xml          033.44  atualiza os impostos das notas pelos XML (services/financeiro/faturamento_impostos_xml.js)
 *
 * Toda nota segue a visibilidade do Gerenciador (acoesFaturamento.condicao: empresas liberadas, 033.17 e fornecedores
 * do colaborador): nota fora dela responde 404.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements = {}, extra = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT, ...extra });
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const dataIso = (v) => {
	if (!v) return null;
	const t = v instanceof Date ? v.toISOString() : String(v);
	return t.slice(0, 10) > '1900-01-01' ? t.slice(0, 10) : null;
};
const texto = (v) => (/[\p{L}1-9]/u.test(String(v ?? '')) ? String(v).trim().replace(/^Servico (\d+)$/, 'Serviço $1') : '');

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 033 - Gerenciador de faturamentos';
const PERMISSOES = {
	imprimir: { codigo: '033.02', nome: '(Re)Imprimir faturamento' },
	relatorios: { codigo: '033.05', nome: 'Relatórios' },
	declaracao: { codigo: '033.18', nome: 'Imprimir Declaração (CSLL e PIS/Pasep)' },
	tributos: { codigo: '033.19', nome: 'Alterar tributos do Faturamento' },
	nfe: { codigo: '033.20', nome: 'Nota Fiscal Eletrônica (NF-e)' },
	espelho: { codigo: '033.35', nome: 'Alterar Tributos do Faturamento ESPELHO' },
	xml: { codigo: '033.44', nome: 'Atualizar Impostos via XML' },
};

function semPermissao(res, acao, permissao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${permissao.nome} (${permissao.codigo})</small>`,
	});
}

/** true se o usuário tem a permissão; senão já respondeu 403. */
async function exigir(req, res, chave, acao) {
	if (await helper.verificarPermissao(PERMISSOES[chave].codigo, req.userId)) return true;
	semPermissao(res, acao, PERMISSOES[chave]);
	return false;
}

/* ------------------------------------------------------------------ regras (sem banco) */

const MODELOS_ELETRONICOS = ['55', '58', '59', '65'];

/** Tipo do documento fiscal eletrônico da nota ('' quando não tem): NF-e, NFC-e, CF-e SAT, MDF-e/outros ou NFS-e. */
function documentoEletronico(nota) {
	const modelo = String(nota.modelo || '').trim();
	const sintegra = String(nota.mod_sintegra || '').trim();
	const impressao = String(nota.tipo_impr || '').trim();
	if (sintegra === '99' || impressao === 'DS') return 'NFS-e';
	if (modelo === '65' || sintegra === '65' || impressao === 'DC') return 'NFC-e';
	if (modelo === '59') return 'CF-e SAT';
	if (modelo === '58') return 'MDF-e';
	if (modelo === '55' || sintegra === '55' || impressao === 'DN') return 'NF-e';
	return '';
}

const ERRO_GRAVACAO = 'Ocorreu um erro durante a gravação deste faturamento no MaestriaTech desktop. Ele deve ser excluído e refeito.';

/** Motivo pelo qual o faturamento não pode ser impresso pelo SAX Web ('' se pode), na ordem do desktop (imprFaturamentoClick). */
function motivoSemImpressao(nota) {
	const eletronico = documentoEletronico(nota);
	if (eletronico === 'NFS-e') return 'Esta nota é uma NFS-e: o DANFSe continua sendo impresso pelo MaestriaTech desktop (Gerenciador de faturamentos > Imprimir) ou pelo site da prefeitura.';
	if (nota.erro_grav === 'S') return ERRO_GRAVACAO;
	if (String(nota.tipo_impr || '').trim() === 'N') return 'A série deste faturamento não está configurada para impressão. Ajuste o tipo de impressão da série no MaestriaTech desktop (Cadastros > Séries).';
	if (nota.origem === 'T') return 'Este faturamento não é de emissão própria (série de terceiros).';
	if (eletronico) {
		if (['R', 'T'].includes(nota.situacao_nfe)) return `Não é possível imprimir uma ${eletronico} rejeitada ou aguardando autorização.`;
		return `Esta nota tem documento fiscal eletrônico (${eletronico}). O DANFE continua sendo impresso pelo MaestriaTech desktop (Gerenciador de faturamentos > Imprimir); no MaestriaTech você pode baixar ou enviar o XML.`;
	}
	return '';
}

/** Declaração de isenção de CSLL e PIS/Pasep: só nota de saída com serviços (imprDeclaraodeIsenodeCSLLePISPasepClick). */
function motivoSemDeclaracao(nota) {
	if (nota.erro_grav === 'S') return ERRO_GRAVACAO;
	if (nota.ent_sai !== 'S' || !(n(nota.total_servicos) > 0)) return 'É necessário que o faturamento seja de saída e que o valor total de serviços seja maior que zero.';
	return '';
}

/** Envio do faturamento não fiscal por e-mail (aaEnviarFaturNaoFiscalPorEmailClick + a visibilidade do item no desktop). */
function motivoSemEmail(nota) {
	if (MODELOS_ELETRONICOS.includes(String(nota.modelo || '').trim()) || nota.origem !== 'P') {
		return 'O envio do faturamento por e-mail vale só para nota sem documento fiscal eletrônico, de série própria. Para NF-e, use "Enviar a NF-e por e-mail".';
	}
	return motivoSemImpressao(nota);
}

/**
 * Texto da declaração configurado na empresa (empresas.CONFIG_DECLAR) com os campos trocados, como o ImprimirDeclar
 * do desktop (FuncoesVendas.pas): ¤ e ¥ guardam aspas e barra invertida; »A0..»C5 são os campos.
 */
function montarDeclaracao(modelo, { cliente = {}, empresa = {}, dataEmissao = null } = {}) {
	const juntar = (endereco, numero, complemento) => [texto(endereco), texto(numero) ? `, ${texto(numero)}` : '', texto(complemento) ? ` - ${texto(complemento)}` : ''].join('');
	const data = dataIso(dataEmissao);
	const meses = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
	const [ano, mes, dia] = data ? data.split('-') : ['', '', ''];
	const campos = {
		A0: String(n(cliente.codigo) || ''), A1: cliente.nome, A2: cliente.apelido, A3: juntar(cliente.endereco, cliente.numero, cliente.complemento),
		A4: cliente.bairro, A5: cliente.cep, A6: cliente.cidade, A7: cliente.estado, A8: cliente.cpf, A9: cliente.rg,
		B0: cliente.telefone_com, B1: cliente.telefone_res, B2: cliente.celular, B3: cliente.email,
		B4: empresa.razao_social, B5: empresa.nome_fantasia, B6: juntar(empresa.endereco, empresa.numero, empresa.complemento),
		B7: empresa.bairro, B8: empresa.cep, B9: empresa.cidade, C0: empresa.estado, C1: empresa.telefone, C2: empresa.fax, C3: empresa.email,
		C4: data ? `${dia}/${mes}/${ano}` : '', C5: data ? `${Number(dia)} de ${meses[Number(mes) - 1]} de ${ano}.` : '',
	};
	let saida = String(modelo || '').replace(/¤/g, '"').replace(/¥/g, '\\');
	saida = saida.replace(/»([ABC]\d)/g, (inteiro, campo) => (Object.prototype.hasOwnProperty.call(campos, campo) ? String(campos[campo] ?? '').trim() : inteiro));
	return saida;
}

const EMAIL_VALIDO = /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/;
/** Lista de e-mails (separados por ; , ou espaço) sem repetição. */
const listaEmails = (valor) => [...new Set(String(valor || '').replace(/=/g, '@').split(/[;,\s]+/).map((t) => t.trim()).filter(Boolean))];

/* ------------------------------------------------------------------ nota da rota */

const SQL_NOTA = () => `
	SELECT nf.CODIGO codigo, nf.FILIAL filial, nf.SERIE serie, nf.NUMERO_NF numero, nf.CLI_FOR cli_for, nf.CODIGO_CLI_FOR codigo_cli_for,
	       nf.SITUACAO_NFE situacao_nfe, TRIM(nf.CHAVE_NFE) chave_nfe, nf.ERRO_GRAV erro_grav, nf.CANCELADA cancelada,
	       nf.TOTAL_SERVICOS total_servicos, nf.IMPRESSO impresso, nf.DATA_ENVIO_EMAIL_NFE data_envio_email, nf.TRANSPORTADORA transportadora,
	       TRIM(s.NOME) serie_nome, TRIM(s.MODELO) modelo, TRIM(s.MOD_SINTEGRA) mod_sintegra, TRIM(s.TIPO_IMPR) tipo_impr, s.ORIGEM origem,
	       t.ENT_SAI ent_sai
	  FROM ${PRI()}.cad_nf nf
	  LEFT JOIN ${PRI()}.series s ON s.CODIGO = nf.SERIE
	  LEFT JOIN ${PRI()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL`;

/** Nota da rota visível ao usuário, ou null (já respondeu 404). */
async function notaDaRota(req, res) {
	const codigo = n(helper.verificarDecodificarPk(req.params.id));
	const [nota] = codigo ? await consultar(`${SQL_NOTA()} WHERE nf.CODIGO = :codigo${await acoesFaturamento.condicao(req, 'nf')}`, { codigo }) : [];
	if (!nota) { res.status(404).json({ message: 'Faturamento não encontrado.' }); return null; }
	return nota;
}

const descricaoNota = (nota) => `nº ${nota.numero} (empresa ${nota.filial}, série ${nota.serie_nome || nota.serie})`;

/* ------------------------------------------------------------------ dados dos impressos */

async function empresaDaNota(filial) {
	const [e] = await consultar(`SELECT FILIAL filial, TRIM(RAZAO_SOCIAL) razao_social, TRIM(NOME_FANTASIA) nome_fantasia, TRIM(NOME_REDUZ) nome_reduz,
		TRIM(CNPJ) cnpj, TRIM(INSCRICAO) inscricao, TRIM(ENDERECO) endereco, TRIM(NUMERO) numero, TRIM(COMPLEMENTO) complemento,
		TRIM(BAIRRO) bairro, TRIM(CIDADE) cidade, TRIM(ESTADO) estado, TRIM(CEP) cep, TRIM(TELEFONE) telefone, TRIM(FAX) fax, TRIM(EMAIL) email
		FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial });
	if (!e) return { filial };
	return Object.fromEntries(Object.entries(e).map(([k, v]) => [k, k === 'filial' ? v : texto(v)]));
}

async function pessoaDaNota(cliFor, codigo) {
	const [p] = cliFor === 'F'
		? await consultar(`SELECT f.CODIGO codigo, f.RAZAO_SOCIAL nome, f.NOME_FANTASIA apelido, TRIM(f.CNPJ) documento, TRIM(f.INSCRICAO) inscricao,
			f.ENDERECO endereco, f.NUMERO numero, f.COMPLEMENTO complemento, f.BAIRRO bairro, f.CIDADE cidade, f.ESTADO estado, f.CEP cep,
			f.TELEFONE telefone, f.CELULAR celular, f.email email FROM ${PUB()}.cad_forn f WHERE f.CODIGO = :c`, { c: codigo })
		: await consultar(`SELECT c.CODIGO codigo, c.NOME nome, c.APELIDO apelido, TRIM(c.CPF) documento, IF(c.FIS_JUR = 'J', TRIM(c.RG), '') inscricao, TRIM(c.RG) rg, /* cliente PJ: IE no campo RG */
			c.ENDERECO endereco, c.NUMERO numero, c.COMPLEMENTO complemento, c.BAIRRO bairro, c.CIDADE cidade, c.ESTADO estado, c.CEP cep,
			c.TELEFONE_COM telefone, c.TELEFONE_RES telefone_res, c.CELULAR celular, c.EMAIL email, c.EMAIL_FISCAL email_fiscal
			FROM ${PUB()}.cad_clie c WHERE c.CODIGO = :c`, { c: codigo });
	if (!p) return { codigo };
	return Object.fromEntries(Object.entries(p).map(([k, v]) => [k, k === 'codigo' ? v : texto(v)]));
}

/** Faturamento (nota sem documento eletrônico): emitente, destinatário, itens, serviços, totais, parcelas, observações e vendedor. */
async function dadosFaturamento(req, nota) {
	const codigo = nota.codigo;
	const [nf] = await consultar(`
		SELECT nf.DATA_EMISSAO data_emissao, nf.DATA_SAIDA_ENTRADA data_saida, nf.HORA_SAIDA_ENTRADA hora_saida, TRIM(nf.CFOP) cfop,
		       nf.PEDIDO pedido, nf.VEND1 vend1, CAST(nf.OBSERVACOES AS CHAR) observacoes,
		       nf.DADOS1 dados1, nf.DADOS2 dados2, nf.DADOS3 dados3, nf.DADOS4 dados4, nf.DADOS5 dados5,
		       nf.ENDERECO_CLI_FOR endereco, nf.NUMERO_CLI_FOR numero, nf.COMPLEMENTO_CLI_FOR complemento, nf.BAIRRO_CLI_FOR bairro,
		       nf.CIDADE_CLI_FOR cidade, nf.ESTADO_CLI_FOR estado, nf.CEP_CLI_FOR cep,
		       nf.QUANTIDADE volumes, nf.ESPECIE especie, nf.PESO_BRUTO peso_bruto, nf.PESO_LIQUIDO peso_liquido, nf.FRETE frete_por,
		       nf.PLACA_VEICULO placa, nf.ESTADO_VEICULO placa_uf,
		       nf.TOTAL_PRODUTOS produtos, nf.DESC_PROD desc_prod, nf.TOTAL_SERVICOS servicos, nf.DESC_SERV desc_serv,
		       nf.VALOR_FRETE frete, nf.VALOR_SEGURO seguro, nf.VALOR_OUTRAS_DESPESAS outras, nf.BASE_ICMS base_icms, nf.VALOR_ICMS icms,
		       nf.BASE_ICMS_SUB base_st, nf.VALOR_ICMS_SUB icms_st, nf.VALOR_IPI ipi, nf.ISSQN iss, nf.TOTAL_NF total,
		       TRIM(t.NOME) transacao, TRIM(t.NATUREZA) natureza, TRIM(fp.DESCRICAO) forma_pagamento, TRIM(cc.NOME) centro_custo,
		       IF(t.DECIMAL_PROD_UNIT > 1, t.DECIMAL_PROD_UNIT, (CASE t.TIPO WHEN 'V' THEN e.DECIMAL_PROD_UNIT_VENDAS WHEN 'C' THEN e.DECIMAL_PROD_UNIT_COMPRAS ELSE e.DECIMAL_PROD_UNIT END)) dec_unit,
		       IF(t.DECIMAL_PROD_QTDE > -1, t.DECIMAL_PROD_QTDE, (CASE t.TIPO WHEN 'V' THEN e.DECIMAL_PROD_QTDE_VENDAS WHEN 'C' THEN e.DECIMAL_PROD_QTDE_COMPRAS ELSE e.DECIMAL_PROD_QTDE END)) dec_qtde
		  FROM ${PRI()}.cad_nf nf
		  LEFT JOIN ${PRI()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL
		  LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = nf.FILIAL
		  LEFT JOIN ${PUB()}.cad_fpgt fp ON fp.CODIGO = nf.FORMA_PAGAMENTO
		  LEFT JOIN ${PRI()}.centro_custo cc ON cc.CODIGO = nf.DEPART
		 WHERE nf.CODIGO = :codigo`, { codigo });

	const [emitente, pessoa, itens, servicos, parcelas, vendedores, transportadora] = await Promise.all([
		empresaDaNota(nota.filial),
		pessoaDaNota(nota.cli_for, nota.codigo_cli_for),
		consultar(`SELECT m.ITEM item, m.PRODUTO produto, TRIM(p.NUM_ORIGINAL) referencia, COALESCE(NULLIF(TRIM(p.DESCRICAO), ''), CONCAT('Produto ', m.PRODUTO)) descricao,
			TRIM(m.COMPLEMENTO) complemento, ${unidades.sql.colunasItem('m')}, m.VALOR_DESCONTO desconto, m.TOTAL total
			FROM ${PRI()}.mvto_produtos m LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = m.PRODUTO
			WHERE m.CHAVE_MVTO = :codigo AND m.TIPO = 'F' ORDER BY m.ITEM`, { codigo }),
		consultar(`SELECT m.ITEM item, m.SERVICO servico, COALESCE(NULLIF(TRIM(x.APLICACAO), ''), NULLIF(TRIM(m.COMPLEMENTO), ''), CONCAT('Servico ', m.SERVICO)) descricao,
			TRIM(m.COMPLEMENTO) complemento, m.QUANTIDADE quantidade, m.VALOR_UNITARIO unitario, m.VALOR_DESCONTO desconto, m.TOTAL total
			FROM ${PRI()}.mvto_servicos m LEFT JOIN ${PUB()}.cad_serv x ON x.CODIGO = m.SERVICO
			WHERE m.CHAVE_MVTO = :codigo ORDER BY m.ITEM`, { codigo }),
		consultar(`SELECT PARCELA parcela, TRIM(DOCUMENTO) documento, VENCIMENTO vencimento, VALOR valor
			FROM ${FIN()}.${nota.ent_sai === 'E' ? 'ct_pagar' : 'ct_receb'} WHERE CHAVE_MVTO = :codigo ORDER BY VENCIMENTO, PARCELA LIMIT 240`, { codigo }), // baixas-somente-leitura
		consultar(`SELECT COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) nome FROM ${PRI()}.vend_nf vn JOIN ${PUB()}.cad_vend v ON v.CODIGO = vn.VENDEDOR
			WHERE vn.COD_NF = :codigo ORDER BY vn.SEQ, vn.CODIGO`, { codigo }),
		n(nota.transportadora) > 0
			? consultar(`SELECT CODIGO codigo, COALESCE(NULLIF(TRIM(RAZAO_SOCIAL), ''), TRIM(NOME_FANTASIA)) nome, TRIM(CNPJ) documento FROM ${PUB()}.cad_forn WHERE CODIGO = :t`, { t: nota.transportadora })
			: [],
	]);
	const d = nf || {};
	let nomesVendedores = vendedores.map((v) => texto(v.nome)).filter(Boolean);
	if (!nomesVendedores.length && n(d.vend1) > 0) {
		const [v] = await consultar(`SELECT COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME)) nome FROM ${PUB()}.cad_vend WHERE CODIGO = :v`, { v: d.vend1 });
		if (v && texto(v.nome)) nomesVendedores = [texto(v.nome)];
	}
	const casas = (v, padrao) => (Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 7 ? Number(v) : padrao);
	return {
		tipo: 'faturamento',
		nota: {
			codigo, numero: nota.numero, serie: nota.serie_nome || String(nota.serie), modelo: nota.modelo || '',
			ent_sai: nota.ent_sai === 'E' ? 'E' : 'S', cancelada: nota.cancelada === 'S', reimpressao: nota.impresso === 'S',
			data_emissao: dataIso(d.data_emissao), data_saida: dataIso(d.data_saida), hora_saida: texto(d.hora_saida) ? String(d.hora_saida).slice(0, 5) : '',
			transacao: texto(d.transacao), natureza: texto(d.natureza), cfop: texto(d.cfop), forma_pagamento: texto(d.forma_pagamento),
			centro_custo: texto(d.centro_custo), pedido: n(d.pedido) || null, observacoes: String(d.observacoes || '').trim(),
			dados_adicionais: [d.dados1, d.dados2, d.dados3, d.dados4, d.dados5].map(texto).filter(Boolean),
			volumes: { quantidade: n(d.volumes), especie: texto(d.especie), peso_bruto: n(d.peso_bruto), peso_liquido: n(d.peso_liquido) },
			frete_por: d.frete_por === 'C' ? 'Emitente' : d.frete_por === 'F' ? 'Destinatário' : '',
			veiculo: texto(d.placa) ? `${texto(d.placa)}${texto(d.placa_uf) ? ` / ${texto(d.placa_uf)}` : ''}` : '',
			casas_unitario: casas(d.dec_unit, 2), casas_quantidade: casas(d.dec_qtde, 3),
		},
		emitente,
		destinatario: {
			tipo: nota.cli_for === 'F' ? 'F' : 'C', codigo: nota.codigo_cli_for,
			nome: pessoa.nome || pessoa.apelido || '', apelido: pessoa.apelido && pessoa.apelido !== pessoa.nome ? pessoa.apelido : '',
			documento: pessoa.documento || '', inscricao: pessoa.inscricao || '',
			// Endereço gravado na nota; sem ele, o do cadastro
			endereco: texto(d.endereco) || pessoa.endereco || '', numero: texto(d.numero) || (texto(d.endereco) ? '' : pessoa.numero || ''),
			complemento: texto(d.complemento) || (texto(d.endereco) ? '' : pessoa.complemento || ''), bairro: texto(d.bairro) || pessoa.bairro || '',
			cidade: texto(d.cidade) || pessoa.cidade || '', estado: texto(d.estado) || pessoa.estado || '', cep: texto(d.cep) || pessoa.cep || '',
			telefone: pessoa.telefone || pessoa.celular || '', email: (nota.cli_for === 'C' ? pessoa.email_fiscal : '') || pessoa.email || '',
		},
		transportadora: transportadora[0] ? { codigo: transportadora[0].codigo, nome: texto(transportadora[0].nome), documento: texto(transportadora[0].documento) } : null,
		vendedores: nomesVendedores,
		itens: itens.map((i) => ({
			item: i.item, produto: i.produto, referencia: texto(i.referencia), descricao: texto(i.descricao), complemento: texto(i.complemento),
			...unidades.camposItem(i), unitario: n(i.unitario), desconto: r2(i.desconto), total: r2(i.total),
		})),
		servicos: servicos.map((s) => ({
			item: s.item, servico: s.servico, descricao: texto(s.descricao), complemento: texto(s.complemento) !== texto(s.descricao) ? texto(s.complemento) : '',
			quantidade: n(s.quantidade), unitario: n(s.unitario), desconto: r2(s.desconto), total: r2(s.total),
		})),
		totais: {
			produtos: r2(d.produtos), desc_prod: r2(d.desc_prod), servicos: r2(d.servicos), desc_serv: r2(d.desc_serv), frete: r2(d.frete),
			seguro: r2(d.seguro), outras: r2(d.outras), base_icms: r2(d.base_icms), icms: r2(d.icms), base_st: r2(d.base_st), icms_st: r2(d.icms_st),
			ipi: r2(d.ipi), iss: r2(d.iss), total: r2(d.total),
		},
		parcelas: parcelas.map((p) => ({ parcela: p.parcela, documento: texto(p.documento), vencimento: dataIso(p.vencimento), valor: r2(p.valor) })),
	};
}

/** Declaração de isenção de CSLL e PIS/Pasep: texto configurado na empresa da nota com os campos do cliente. */
async function dadosDeclaracao(nota) {
	const [cfg] = await consultar(`SELECT CONFIG_DECLAR modelo, FORMA_DECLAR forma FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial: nota.filial });
	if (!cfg || !String(cfg.modelo || '').trim()) {
		return { erro: 'A empresa da nota não tem o texto da declaração configurado. Configure-o no MaestriaTech desktop (configuração da Declaração de CSLL e PIS/Pasep da empresa) e tente de novo.' };
	}
	const [nf] = await consultar(`SELECT DATA_EMISSAO data_emissao FROM ${PRI()}.cad_nf WHERE CODIGO = :c`, { c: nota.codigo });
	const [cliente] = await consultar(`SELECT CODIGO codigo, NOME nome, APELIDO apelido, ENDERECO endereco, NUMERO numero, COMPLEMENTO complemento, BAIRRO bairro,
		CEP cep, CIDADE cidade, ESTADO estado, CPF cpf, RG rg, TELEFONE_COM telefone_com, TELEFONE_RES telefone_res, CELULAR celular, EMAIL email
		FROM ${PUB()}.cad_clie WHERE CODIGO = :c`, { c: nota.codigo_cli_for });
	const empresa = await empresaDaNota(nota.filial);
	return {
		tipo: 'declaracao',
		nota: { codigo: nota.codigo, numero: nota.numero, serie: nota.serie_nome || String(nota.serie) },
		forma: String(cfg.forma || '').trim().toUpperCase() === 'M' ? 'M' : 'H',
		texto: montarDeclaracao(cfg.modelo, { cliente: cliente || {}, empresa, dataEmissao: nf && nf.data_emissao }),
	};
}

/** Formulário de remessa (controle de devoluções em garantia): itens com a nota e o cliente referenciados. */
async function dadosRemessa(nota) {
	const [nf] = await consultar(`SELECT nf.DATA_EMISSAO data_emissao, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) vendedor
		FROM ${PRI()}.cad_nf nf LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = nf.VEND1 AND nf.VEND1 > 0 WHERE nf.CODIGO = :c`, { c: nota.codigo });
	const itens = await consultar(`SELECT m.ITEM item, TRIM(p.NUM_ORIGINAL) referencia, COALESCE(NULLIF(TRIM(p.DESCRICAO), ''), CONCAT('Produto ', m.PRODUTO)) descricao,
		TRIM(m.COMPLEMENTO) complemento, r.NUMERO_NF nota_referenciada, c.CODIGO cliente_codigo, COALESCE(NULLIF(TRIM(c.NOME), ''), TRIM(c.APELIDO)) cliente_nome,
		CAST(o.OBSERVACOES AS CHAR) observacoes
		FROM ${PRI()}.mvto_produtos m
		LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = m.PRODUTO
		LEFT JOIN ${PRI()}.cad_nf r ON r.CODIGO = m.CODIGO_NF_REFERENCIADA AND m.CODIGO_NF_REFERENCIADA > 0
		LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = r.CODIGO_CLI_FOR
		LEFT JOIN ${PRI()}.obs_mvto_prod o ON o.CHAVE_MVTO = m.CHAVE_MVTO AND o.ITEM = m.ITEM
		WHERE m.CHAVE_MVTO = :c AND m.TIPO = 'F' ORDER BY m.ITEM`, { c: nota.codigo });
	return {
		tipo: 'remessa',
		nota: { codigo: nota.codigo, numero: nota.numero, serie: nota.serie_nome || String(nota.serie), data_emissao: dataIso(nf && nf.data_emissao) },
		vendedor: texto(nf && nf.vendedor),
		emitente: await empresaDaNota(nota.filial),
		itens: itens.map((i, k) => ({
			numero: k + 1, referencia: texto(i.referencia), descricao: texto(i.descricao), complemento: texto(i.complemento),
			cliente: i.cliente_codigo ? `${i.cliente_codigo}/${texto(i.cliente_nome)}` : '', nota_referenciada: n(i.nota_referenciada) || '',
			observacoes: String(i.observacoes || '').trim(),
		})),
	};
}

const UNIDADES_PESO = { 0: '', 1: 'kg', 2: 'g' };

/** Declaração de conteúdo (envio pelos Correios): remetente, destinatário, itens com peso (parâmetro DEFINICAO_KILO_GRAMA). */
async function dadosEnvio(nota) {
	const [param] = await consultar(`SELECT DEFINICAO_KILO_GRAMA d FROM ${PRI()}.parametros LIMIT 1`).catch(() => []);
	const itens = await consultar(`SELECT m.ITEM item, COALESCE(NULLIF(TRIM(p.DESCRICAO), ''), CONCAT('Produto ', m.PRODUTO)) descricao, m.QUANTIDADE quantidade,
		m.TOTAL total, (m.QUANTIDADE * IFNULL(p.peso, 0)) peso
		FROM ${PRI()}.mvto_produtos m LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = m.PRODUTO
		WHERE m.CHAVE_MVTO = :c AND m.TIPO = 'F' ORDER BY m.ITEM`, { c: nota.codigo });
	const [remetente, pessoa] = await Promise.all([empresaDaNota(nota.filial), pessoaDaNota(nota.cli_for, nota.codigo_cli_for)]);
	const linhas = itens.map((i) => ({ descricao: texto(i.descricao), quantidade: n(i.quantidade), peso: Math.round(n(i.peso) * 1000) / 1000, total: r2(i.total) }));
	return {
		tipo: 'envio',
		nota: { codigo: nota.codigo, numero: nota.numero, serie: nota.serie_nome || String(nota.serie) },
		unidade_peso: UNIDADES_PESO[n(param && param.d)] || '',
		remetente,
		destinatario: pessoa,
		itens: linhas,
		totais: {
			quantidade: linhas.reduce((s, l) => s + l.quantidade, 0), peso: Math.round(linhas.reduce((s, l) => s + l.peso, 0) * 1000) / 1000,
			total: r2(linhas.reduce((s, l) => s + l.total, 0)),
		},
	};
}

const DOCUMENTOS = {
	faturamento: { permissao: 'imprimir', acao: 'imprimir o faturamento', motivo: motivoSemImpressao, dados: dadosFaturamento },
	declaracao: { permissao: 'declaracao', acao: 'imprimir a declaração de isenção de CSLL e PIS/Pasep', motivo: motivoSemDeclaracao, dados: (req, nota) => dadosDeclaracao(nota) },
	remessa: { permissao: 'imprimir', acao: 'imprimir o formulário de remessa', motivo: () => '', dados: (req, nota) => dadosRemessa(nota) },
	envio: { permissao: 'imprimir', acao: 'imprimir a declaração de conteúdo para envio', motivo: () => '', dados: (req, nota) => dadosEnvio(nota) },
};

/* ------------------------------------------------------------------ GET /faturamentos/:id/documento/:tipo */

module.exports.documento = async function (req, res) {
	try {
		const doc = DOCUMENTOS[req.params.tipo];
		if (!doc) return res.status(404).json({ message: 'Documento não encontrado.' });
		if (!(await exigir(req, res, doc.permissao, doc.acao))) return;
		const nota = await notaDaRota(req, res);
		if (!nota) return;
		const motivo = doc.motivo(nota);
		if (motivo) return res.status(422).json({ message: motivo });
		if (req.query.verificar === '1') {
			return res.json({ pode: true, reimpressao: nota.impresso === 'S', numero: nota.numero, serie: nota.serie_nome || String(nota.serie) });
		}
		const dados = await doc.dados(req, nota);
		if (dados.erro) return res.status(422).json({ message: dados.erro });
		res.json(dados);
	} catch (erro) {
		console.error('Documento do faturamento:', erro);
		res.status(500).json({ message: 'Erro ao montar o documento do faturamento.' });
	}
};

/* ------------------------------------------------------------------ POST /faturamentos/:id/impresso */

module.exports.impresso = async function (req, res) {
	try {
		if (!(await exigir(req, res, 'imprimir', 'imprimir o faturamento'))) return;
		const nota = await notaDaRota(req, res);
		if (!nota) return;
		const motivo = motivoSemImpressao(nota);
		if (motivo) return res.status(422).json({ message: motivo });
		await principal.query(`UPDATE ${PRI()}.cad_nf SET IMPRESSO = 'S' WHERE CODIGO = :codigo`, { replacements: { codigo: nota.codigo } });
		await auditoria.registrar(req, {
			tabela: 'cad_nf', entidade: 'Faturamento', registroId: nota.codigo, acao: 'A',
			rotulos: { impresso: 'Impresso' }, antes: { impresso: nota.impresso === 'S' ? 'Sim' : 'Não' }, depois: { impresso: 'Sim' },
			descricao: descricaoNota(nota),
		});
		// Mesmo texto do desktop (imprFaturamentoClick)
		await auditoria.logDesktop(req, '5', `IMPRESSÃO/REIMPRESSÃO DE FATURAMENTO - Fatur.: ${nota.serie_nome || nota.serie}-${String(nota.numero).padStart(9, '0')} (MaestriaTech)`);
		res.json({ message: 'Faturamento marcado como impresso.', reimpressao: nota.impresso === 'S' });
	} catch (erro) {
		console.error('Impressão do faturamento:', erro);
		res.status(500).json({ message: 'Erro ao marcar o faturamento como impresso.' });
	}
};

/* ------------------------------------------------------------------ e-mail do faturamento não fiscal */

async function emailsDaNota(nota) {
	const pessoa = await pessoaDaNota(nota.cli_for, nota.codigo_cli_for);
	// Desktop: cliente = EMAIL_FISCAL; fornecedor = email do cadastro; transportadora = e-mail do fornecedor da transportadora
	const principalEmail = listaEmails(nota.cli_for === 'C' ? pessoa.email_fiscal || pessoa.email : pessoa.email).filter((e) => EMAIL_VALIDO.test(e));
	let transportadora = [];
	if (n(nota.transportadora) > 0) {
		const [t] = await consultar(`SELECT email, COALESCE(NULLIF(TRIM(RAZAO_SOCIAL), ''), TRIM(NOME_FANTASIA)) nome FROM ${PUB()}.cad_forn WHERE CODIGO = :t`, { t: nota.transportadora });
		transportadora = t ? listaEmails(t.email).filter((e) => EMAIL_VALIDO.test(e)) : [];
	}
	return { pessoa, principal: principalEmail, transportadora };
}

module.exports.emailInfo = async function (req, res) {
	try {
		if (!(await exigir(req, res, 'nfe', 'enviar o faturamento por e-mail'))) return;
		const nota = await notaDaRota(req, res);
		if (!nota) return;
		const motivo = motivoSemEmail(nota);
		if (motivo) return res.status(422).json({ message: motivo });
		const emails = await emailsDaNota(nota);
		res.json({
			codigo: nota.codigo, numero: nota.numero, serie: nota.serie_nome || String(nota.serie),
			envio_anterior: dataIso(nota.data_envio_email),
			destinatario: { tipo: nota.cli_for === 'F' ? 'F' : 'C', nome: emails.pessoa.nome || emails.pessoa.apelido || '', emails: emails.principal },
			transportadora: { emails: emails.transportadora },
			// Padrão do desktop: cliente e transportadora (cliente) ou fornecedor
			sugestao: nota.cli_for === 'F' ? emails.principal : [...new Set([...emails.principal, ...emails.transportadora])],
		});
	} catch (erro) {
		console.error('E-mail do faturamento (destinatários):', erro);
		res.status(500).json({ message: 'Erro ao buscar os destinatários do faturamento.' });
	}
};

/**
 * Corpo: { para: "a@b.com; c@d.com", mensagem, pdf: base64 do PDF gerado pelo SAX Web (Billing_documents::email), arquivo }.
 * Envia pelo servidor de e-mail da empresa da nota (o mesmo da NF-e) e grava DATA_ENVIO_EMAIL_NFE, como o desktop.
 */
module.exports.email = async function (req, res) {
	try {
		if (!(await exigir(req, res, 'nfe', 'enviar o faturamento por e-mail'))) return;
		const nota = await notaDaRota(req, res);
		if (!nota) return;
		const motivo = motivoSemEmail(nota);
		if (motivo) return res.status(422).json({ message: motivo });

		const corpo = req.body || {};
		const para = listaEmails(corpo.para);
		const erros = [];
		if (!para.length) erros.push('Informe o e-mail do destinatário.');
		const invalidos = para.filter((e) => !EMAIL_VALIDO.test(e));
		if (invalidos.length) erros.push(`E-mail inválido: ${invalidos.join(', ')}.`);
		if (para.length > 10) erros.push('Informe no máximo 10 destinatários.');
		const pdf = Buffer.from(String(corpo.pdf || ''), 'base64');
		if (pdf.length < 100 || pdf.slice(0, 4).toString('latin1') !== '%PDF') erros.push('O PDF do faturamento não foi gerado. Tente de novo.');
		if (pdf.length > 10 * 1024 * 1024) erros.push('O PDF do faturamento passou de 10 MB.');
		if (erros.length) return res.status(422).json({ message: erros.join(' '), erros });

		const smtp = await acoesFaturamento.smtpDaEmpresa(nota.filial);
		if (smtp.erro) return res.status(422).json({ message: smtp.erro, erros: [smtp.erro] });

		const identificacao = `${nota.serie_nome || nota.serie}-${nota.numero}`;
		const mensagem = String(corpo.mensagem || '').trim().slice(0, 2000);
		const escapar = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
		// Assunto e texto do desktop (aaEnviarFaturNaoFiscalPorEmailClick)
		const textoDesktop = `Segue anexo nota fiscal nr:${identificacao}`;
		const html = `<p>${escapar(textoDesktop)}${smtp.empresa ? ` - ${escapar(smtp.empresa)}` : ''}.</p>` + (mensagem ? `<p style="white-space:pre-line">${escapar(mensagem)}</p>` : '');
		const arquivo = /^[\w.-]{1,80}\.pdf$/i.test(String(corpo.arquivo || '')) ? String(corpo.arquivo) : `faturamento-${nota.numero}.pdf`;
		try {
			await nodemailer.createTransport(smtp.transporte).sendMail({
				from: smtp.de, to: para.join(', '), subject: `Nota Fiscal -${identificacao}`, html,
				attachments: [{ filename: arquivo, content: pdf, contentType: 'application/pdf' }],
			});
		} catch (erroEnvio) {
			console.error('E-mail do faturamento:', erroEnvio.message);
			await auditoria.logDesktop(req, '5', `FALHA NO ENVIO POR E-MAIL${textoDesktop}\n${erroEnvio.message}`);
			return res.status(502).json({ message: `O servidor de e-mail da empresa não aceitou o envio: ${erroEnvio.message}. Confira a configuração em Empresa > E-mail no MaestriaTech desktop.` });
		}

		const hoje = new Date().toISOString().slice(0, 10);
		await principal.query(`UPDATE ${PRI()}.cad_nf SET DATA_ENVIO_EMAIL_NFE = :hoje WHERE CODIGO = :codigo`, { replacements: { hoje, codigo: nota.codigo } });
		await auditoria.registrar(req, {
			tabela: 'cad_nf', entidade: 'Faturamento', registroId: nota.codigo, acao: 'A',
			rotulos: { data_envio_email_nfe: 'Envio do faturamento por e-mail', destinatario_email: 'Destinatários do e-mail' },
			antes: { data_envio_email_nfe: dataIso(nota.data_envio_email) || '', destinatario_email: '' },
			depois: { data_envio_email_nfe: hoje, destinatario_email: para.join(', ') },
			descricao: descricaoNota(nota),
		});
		await auditoria.logDesktop(req, '5', textoDesktop);
		res.json({ message: `Faturamento ${identificacao} enviado para ${para.join(', ')}.`, enviado_para: para, data_envio: hoje });
	} catch (erro) {
		console.error('E-mail do faturamento:', erro);
		res.status(500).json({ message: 'Erro ao enviar o faturamento por e-mail.' });
	}
};

/* ------------------------------------------------------------------ tributos (só leitura) */

/** Tributos da nota (cad_nf) e dos itens (mvto_produtos/mvto_servicos + mvto_tributos), ou do espelho (sufixo _espelho). */
async function lerTributos(codigo, espelho) {
	const sx = espelho ? '_espelho' : '';
	const [nf] = await consultar(`SELECT CODIGO codigo, BASE_ICMS base_icms, VALOR_ICMS valor_icms, BASE_ICMS_SUB base_icms_st, VALOR_ICMS_SUB valor_icms_st,
		VALOR_ICMS_REC icms_recolhido, BASE_IPI base_ipi, VALOR_IPI valor_ipi, PIS_DEST valor_pis, COFINS_DEST valor_cofins, CSLL_DEST valor_csll,
		BASE_FCP base_fcp, VALOR_FCP valor_fcp, BASE_FCPST base_fcpst, VALOR_FCPST valor_fcpst, VALOR_DIFAL valor_difal,
		BASE_ICMS_MONOFASICO base_icms_monofasico, VALOR_ICMS_MONOFASICO valor_icms_monofasico, VALOR_ICMS_DESONERADO valor_icms_desonerado,
		VALOR_IPI_DEVOLVIDO valor_ipi_devolvido, BASE_II base_ii, VALOR_II valor_ii, BASE_ISSQN base_iss, ISSQN valor_iss,
		TOTAL_PRODUTOS total_produtos, TOTAL_SERVICOS total_servicos, TOTAL_NF total_nf,
		CAST(JUST_ICMS AS CHAR) just_icms_1, CAST(JUST_ICMS_2 AS CHAR) just_icms_2, CAST(JUST_ICMS_3 AS CHAR) just_icms_3,
		CAST(JUST_IPI_1 AS CHAR) just_ipi_1, CAST(JUST_IPI_2 AS CHAR) just_ipi_2, CAST(JUST_IPI_3 AS CHAR) just_ipi_3
		FROM ${PRI()}.cad_nf${sx} WHERE CODIGO = :codigo`, { codigo });
	if (!nf) return null;
	const [itens, servicos] = await Promise.all([
		consultar(`SELECT m.ITEM item, m.PRODUTO produto, COALESCE(NULLIF(TRIM(p.DESCRICAO), ''), CONCAT('Produto ', m.PRODUTO)) descricao,
			TRIM(m.CFOP) cfop, TRIM(m.CST) cst, TRIM(m.CST_IPI) cst_ipi, TRIM(m.CST_PIS) cst_pis, TRIM(m.CST_COFINS) cst_cofins,
			m.QUANTIDADE quantidade, m.TOTAL total, m.VALOR_DESCONTO desconto,
			m.ALIQ_ICMS aliq_icms, m.INCI_ICMS inci_icms, m.ALIQ_SUBST aliq_st, m.MARG_SUBST marg_st, m.ALIQ_VAL_IPI aliq_ipi, m.TIPO_TRIBUT_IPI tipo_ipi,
			m.ALIQ_PIS aliq_pis, m.ALIQ_COFINS aliq_cofins, m.ALIQ_FCP aliq_fcp, m.VALOR_DIFAL valor_difal_item,
			m.CREDITAR_ICMS creditar_icms, m.CREDITAR_ICMSST creditar_icmsst, m.CREDITAR_IPI creditar_ipi,
			t.BASE_ICMS base_icms, t.VALOR_ICMS valor_icms, t.VALOR_REC_ICMS valor_rec_icms, t.BASE_SUBST base_st, t.VALOR_SUBST valor_st,
			t.BASE_SUBTR base_subtr, t.VALOR_SUBTR valor_subtr, t.BASE_IPI base_ipi, t.VALOR_IPI valor_ipi, t.BASE_PIS base_pis, t.VALOR_PIS valor_pis,
			t.BASE_COFINS base_cofins, t.VALOR_COFINS valor_cofins, t.BASE_FCP base_fcp, t.VALOR_FCP valor_fcp, t.BASE_FCPST base_fcpst,
			t.VALOR_FCPST valor_fcpst, t.VL_ICMS_UF_DEST valor_difal
			FROM ${PRI()}.mvto_produtos${sx} m
			LEFT JOIN ${PRI()}.mvto_tributos${sx} t ON t.CHAVE_MVTO = m.CHAVE_MVTO AND t.ITEM = m.ITEM AND t.PROD_SERV = 'P'
			LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = m.PRODUTO
			WHERE m.CHAVE_MVTO = :codigo AND m.TIPO = 'F' ORDER BY m.ITEM`, { codigo }),
		consultar(`SELECT m.ITEM item, m.SERVICO servico, COALESCE(NULLIF(TRIM(x.APLICACAO), ''), CONCAT('Servico ', m.SERVICO)) descricao, TRIM(m.CFOP) cfop,
			m.TOTAL total, m.VALOR_DESCONTO desconto, m.ALIQ_ISS aliq_iss, TRIM(m.CST_PIS) cst_pis, TRIM(m.CST_COFINS) cst_cofins,
			m.ALIQ_PIS aliq_pis, m.ALIQ_COFINS aliq_cofins,
			t.BASE_ISS base_iss, t.VALOR_ISS valor_iss, t.BASE_PIS base_pis, t.VALOR_PIS valor_pis, t.BASE_COFINS base_cofins, t.VALOR_COFINS valor_cofins
			FROM ${PRI()}.mvto_servicos${sx} m
			LEFT JOIN ${PRI()}.mvto_tributos${sx} t ON t.CHAVE_MVTO = m.CHAVE_MVTO AND t.ITEM = m.ITEM AND t.PROD_SERV = 'S'
			LEFT JOIN ${PUB()}.cad_serv x ON x.CODIGO = m.SERVICO
			WHERE m.CHAVE_MVTO = :codigo ORDER BY m.ITEM`, { codigo }).catch(() => []),
	]);
	const numericos = (o, fora = []) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fora.includes(k) || (typeof v === 'string' && !/^-?\d+(\.\d+)?$/.test(v))
		? (k === 'descricao' ? texto(v) : v === null ? '' : String(v).trim()) : n(v)]));
	const textos = ['cfop', 'cst', 'cst_ipi', 'cst_pis', 'cst_cofins', 'descricao', 'tipo_ipi', 'creditar_icms', 'creditar_icmsst', 'creditar_ipi'];
	const listaItens = itens.map((i) => numericos(i, textos));
	const listaServicos = servicos.map((s) => numericos(s, textos));
	const somar = (lista, campo) => r2(lista.reduce((s, l) => s + n(l[campo]), 0));
	const totais = numericos(nf, ['just_icms_1', 'just_icms_2', 'just_icms_3', 'just_ipi_1', 'just_ipi_2', 'just_ipi_3']);
	return {
		totais: {
			...Object.fromEntries(Object.entries(totais).filter(([k]) => !k.startsWith('just_') && k !== 'codigo')),
			// cad_nf não guarda as bases de PIS/COFINS: soma dos itens, como a janela do desktop
			base_pis: r2(somar(listaItens, 'base_pis') + somar(listaServicos, 'base_pis')),
			base_cofins: r2(somar(listaItens, 'base_cofins') + somar(listaServicos, 'base_cofins')),
		},
		justificativas: {
			icms: [totais.just_icms_1, totais.just_icms_2, totais.just_icms_3].map(texto).filter(Boolean),
			ipi: [totais.just_ipi_1, totais.just_ipi_2, totais.just_ipi_3].map(texto).filter(Boolean),
		},
		itens: listaItens,
		servicos: listaServicos,
	};
}

async function tributos(req, res, espelho) {
	try {
		const chave = espelho ? 'espelho' : 'tributos';
		if (!(await exigir(req, res, chave, espelho ? 'ver os tributos do faturamento espelho' : 'ver os tributos do faturamento'))) return;
		const nota = await notaDaRota(req, res);
		if (!nota) return;
		const dados = await lerTributos(nota.codigo, espelho);
		if (!dados) return res.status(404).json({ message: espelho ? 'Esta nota não foi sincronizada no espelho.' : 'Faturamento não encontrado.' });
		res.json({
			codigo: nota.codigo, numero: nota.numero, serie: nota.serie_nome || String(nota.serie), filial: nota.filial,
			cancelada: nota.cancelada === 'S' || nota.situacao_nfe === 'C', espelho: !!espelho,
			aviso: 'Consulta só para leitura: a alteração dos tributos continua no MaestriaTech desktop (Gerenciador de faturamentos > Alterar tributos).',
			...dados,
		});
	} catch (erro) {
		console.error('Tributos do faturamento:', erro);
		res.status(500).json({ message: 'Erro ao buscar os tributos do faturamento.' });
	}
}
module.exports.tributos = (req, res) => tributos(req, res, false);
module.exports.tributosEspelho = (req, res) => tributos(req, res, true);

/* ------------------------------------------------------------------ GET /faturamentos/informacoes_fiscais */

/**
 * Condição (alias cad_nf, começa com " AND ") dos filtros principais da listagem GET /faturamentos: visibilidade,
 * texto, período (DATA_SAIDA_ENTRADA), empresa, série, situação da NF-e, entrada/saída, cliente/fornecedor, fornecedor,
 * vendedor e o filtro avançado (catálogo de faturamento_filtros.js). Devolve { sql } ou { erro: { status, message } }.
 */
async function condicaoListagem(req) {
	const q = req.query || {};
	const esc = (v) => principal.escape(v);
	let sql = await acoesFaturamento.condicao(req, 'cad_nf');
	const txt = String(q.texto || '').trim();
	if (txt) {
		if (['"', ',', '.', '+', '-', '*'].includes(txt.slice(-1)) && /^\d+$/.test(txt.slice(0, -1))) {
			sql += ` AND cad_nf.CODIGO = ${n(helper.verificarDecodificarPk(txt.slice(0, -1)))}`;
		} else {
			for (const t of txt.replace(/"/g, '').split(' ').map((p) => p.trim()).filter(Boolean)) {
				const termo = esc(`%${t}%`);
				sql += ` AND (cad_nf.FILIAL LIKE ${termo} OR cad_nf.SERIE LIKE ${termo} OR cad_nf.NUMERO_NF LIKE ${termo} OR cad_nf.DATA_SAIDA_ENTRADA LIKE ${termo}
					OR (cad_nf.CLI_FOR = 'F' AND cad_nf.CODIGO_CLI_FOR IN (SELECT f.CODIGO FROM ${PUB()}.cad_forn f WHERE f.RAZAO_SOCIAL LIKE ${termo} OR f.NOME_FANTASIA LIKE ${termo}))
					OR (cad_nf.CLI_FOR = 'C' AND cad_nf.CODIGO_CLI_FOR IN (SELECT c.CODIGO FROM ${PUB()}.cad_clie c WHERE c.NOME LIKE ${termo} OR c.APELIDO LIKE ${termo})))`;
			}
		}
	}
	const data = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : '');
	if (data(q.data_inicial)) sql += ` AND DATE(cad_nf.DATA_SAIDA_ENTRADA) >= ${esc(data(q.data_inicial))}`;
	if (data(q.data_final)) sql += ` AND DATE(cad_nf.DATA_SAIDA_ENTRADA) <= ${esc(data(q.data_final))}`;
	if (q.filial !== undefined && q.filial !== '') {
		if (!/^\d+$/.test(String(q.filial))) return { erro: { status: 422, message: 'Empresa inválida.' } };
		if (!(await filiais.liberada(req, q.filial))) return { erro: { status: 403, message: 'Esta empresa não está liberada para você.' } };
		sql += ` AND cad_nf.FILIAL = ${n(q.filial)}`;
	}
	if (q.serie !== undefined && q.serie !== '') sql += ` AND cad_nf.SERIE = ${n(helper.verificarDecodificarPk(q.serie))}`;
	if (q.situacao_nfe !== undefined && q.situacao_nfe !== '') {
		const situacoes = String(q.situacao_nfe).toUpperCase().split(',').map((v) => v.trim()).filter((v) => /^[NTRPADC]$/.test(v));
		sql += ` AND cad_nf.SITUACAO_NFE IN (${situacoes.length ? situacoes.map(esc).join(', ') : "'-'"})`;
	}
	if (q.ent_sai === 'E' || q.ent_sai === 'S') {
		sql += ` AND EXISTS (SELECT 1 FROM ${PRI()}.transacoes tx WHERE tx.CODIGO = cad_nf.TRANSACAO AND tx.FILIAL = cad_nf.FILIAL AND tx.ENT_SAI = ${esc(q.ent_sai)})`;
	}
	if (q.cli_for === 'C' || q.cli_for === 'F') sql += ` AND cad_nf.CLI_FOR = ${esc(q.cli_for)}`;
	if (q.fornecedor !== undefined && q.fornecedor !== '') sql += ` AND cad_nf.CLI_FOR = 'F' AND cad_nf.CODIGO_CLI_FOR = ${n(helper.verificarDecodificarPk(q.fornecedor))}`;
	const vendedores = String(q.vend1 || q.vendedor || '').split(',').map((v) => n(v)).filter(Boolean);
	if (vendedores.length) sql += ` AND cad_nf.VEND1 IN (${vendedores.join(', ')})`;
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtrosFaturamento.campos(), { permitido: await filtrosFaturamento.permitido(req) });
			if (compilado.sql) sql += ` AND (${sqlComValores(compilado, esc)})`;
		} catch (erro) {
			if (erro instanceof ErroFiltro) return { erro: { status: 422, message: erro.message } };
			throw erro;
		}
	}
	return { sql };
}

const LIMITE_LINHAS = 200000;

function sqlInformacoesFiscais(condicao, modo) {
	const nome = acoesFaturamento.sqlNome(modo, 'cad_nf');
	const nota = `cad_nf.CODIGO nota, cad_nf.FILIAL filial, TRIM(s.NOME) serie, cad_nf.NUMERO_NF numero, DATE(cad_nf.DATA_SAIDA_ENTRADA) data,
		cad_nf.CLI_FOR cli_for, cad_nf.CODIGO_CLI_FOR codigo_cli_for, ${nome} nome,
		(CASE WHEN cad_nf.CLI_FOR = 'F' THEN (SELECT TRIM(f.CNPJ) FROM ${PUB()}.cad_forn f WHERE f.CODIGO = cad_nf.CODIGO_CLI_FOR)
		      ELSE (SELECT TRIM(c.CPF) FROM ${PUB()}.cad_clie c WHERE c.CODIGO = cad_nf.CODIGO_CLI_FOR) END) documento,
		IF(tr.ENT_SAI = 'E', 'E', 'S') ent_sai, cad_nf.SITUACAO_NFE situacao_nfe, cad_nf.TOTAL_PRODUTOS total_produtos,
		cad_nf.TOTAL_SERVICOS total_servicos, cad_nf.DESC_PROD desc_prod, cad_nf.DESC_SERV desc_serv, cad_nf.TOTAL_NF total_nf`;
	const juntas = `LEFT JOIN ${PRI()}.series s ON s.CODIGO = cad_nf.SERIE
		LEFT JOIN ${PRI()}.transacoes tr ON tr.CODIGO = cad_nf.TRANSACAO AND tr.FILIAL = cad_nf.FILIAL`;
	return `
		SELECT ${nota}, 'P' tipo_item, m.ITEM item, m.PRODUTO codigo, COALESCE(NULLIF(TRIM(p.DESCRICAO), ''), CONCAT('Produto ', m.PRODUTO)) descricao,
		       TRIM(cf.NCM) ncm, TRIM(m.CFOP) cfop, TRIM(m.CST) cst, TRIM(m.CST_IPI) cst_ipi, TRIM(m.CST_PIS) cst_pis, TRIM(m.CST_COFINS) cst_cofins,
		       m.QUANTIDADE quantidade, m.TOTAL total, m.VALOR_DESCONTO desconto,
		       t.BASE_ICMS base_icms, m.ALIQ_ICMS aliq_icms, t.VALOR_ICMS valor_icms,
		       t.BASE_SUBST base_st, m.ALIQ_SUBST aliq_st, t.VALOR_SUBST valor_st,
		       t.BASE_IPI base_ipi, m.ALIQ_VAL_IPI aliq_ipi, t.VALOR_IPI valor_ipi,
		       t.BASE_PIS base_pis, m.ALIQ_PIS aliq_pis, t.VALOR_PIS valor_pis,
		       t.BASE_COFINS base_cofins, m.ALIQ_COFINS aliq_cofins, t.VALOR_COFINS valor_cofins,
		       t.BASE_FCP base_fcp, m.ALIQ_FCP aliq_fcp, t.VALOR_FCP valor_fcp,
		       t.BASE_FCPST base_fcpst, t.ALIQ_FCPST aliq_fcpst, t.VALOR_FCPST valor_fcpst, t.VL_ICMS_UF_DEST valor_difal,
		       0 base_iss, 0 aliq_iss, 0 valor_iss
		  FROM ${PRI()}.cad_nf cad_nf ${juntas}
		  JOIN ${PRI()}.mvto_produtos m ON m.CHAVE_MVTO = cad_nf.CODIGO AND m.TIPO = 'F'
		  LEFT JOIN ${PRI()}.mvto_tributos t ON t.CHAVE_MVTO = m.CHAVE_MVTO AND t.ITEM = m.ITEM AND t.PROD_SERV = 'P'
		  LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = m.PRODUTO
		  LEFT JOIN ${PUB()}.class_fiscal cf ON cf.CODIGO = p.CLASS_FISCAL
		 WHERE 1 = 1${condicao}
		UNION ALL
		SELECT ${nota}, 'S' tipo_item, m.ITEM item, m.SERVICO codigo, COALESCE(NULLIF(TRIM(x.APLICACAO), ''), NULLIF(TRIM(m.COMPLEMENTO), ''), CONCAT('Servico ', m.SERVICO)) descricao,
		       '' ncm, TRIM(m.CFOP) cfop, '' cst, '' cst_ipi, TRIM(m.CST_PIS) cst_pis, TRIM(m.CST_COFINS) cst_cofins,
		       m.QUANTIDADE quantidade, m.TOTAL total, m.VALOR_DESCONTO desconto,
		       t.BASE_ICMS base_icms, 0 aliq_icms, t.VALOR_ICMS valor_icms, t.BASE_SUBST base_st, 0 aliq_st, t.VALOR_SUBST valor_st,
		       t.BASE_IPI base_ipi, 0 aliq_ipi, t.VALOR_IPI valor_ipi, t.BASE_PIS base_pis, m.ALIQ_PIS aliq_pis, t.VALOR_PIS valor_pis,
		       t.BASE_COFINS base_cofins, m.ALIQ_COFINS aliq_cofins, t.VALOR_COFINS valor_cofins, t.BASE_FCP base_fcp, 0 aliq_fcp, t.VALOR_FCP valor_fcp,
		       t.BASE_FCPST base_fcpst, t.ALIQ_FCPST aliq_fcpst, t.VALOR_FCPST valor_fcpst, t.VL_ICMS_UF_DEST valor_difal,
		       t.BASE_ISS base_iss, m.ALIQ_ISS aliq_iss, t.VALOR_ISS valor_iss
		  FROM ${PRI()}.cad_nf cad_nf ${juntas}
		  JOIN ${PRI()}.mvto_servicos m ON m.CHAVE_MVTO = cad_nf.CODIGO
		  LEFT JOIN ${PRI()}.mvto_tributos t ON t.CHAVE_MVTO = m.CHAVE_MVTO AND t.ITEM = m.ITEM AND t.PROD_SERV = 'S'
		  LEFT JOIN ${PUB()}.cad_serv x ON x.CODIGO = m.SERVICO
		 WHERE 1 = 1${condicao}`;
}

const TEXTOS_FISCAIS = ['serie', 'numero', 'data', 'cli_for', 'nome', 'documento', 'ent_sai', 'situacao_nfe', 'tipo_item', 'descricao', 'ncm', 'cfop', 'cst', 'cst_ipi', 'cst_pis', 'cst_cofins'];

module.exports.informacoesFiscais = async function (req, res) {
	try {
		if (!(await exigir(req, res, 'relatorios', 'gerar relatórios do Gerenciador de faturamentos'))) return;
		const { sql: condicao, erro } = await condicaoListagem(req);
		if (erro) return res.status(erro.status).json({ message: erro.message, erros: [erro.message] });
		const modo = await acoesFaturamento.modoNome(req);
		const base = sqlInformacoesFiscais(condicao, modo);
		if (req.query.somente_total === '1') {
			const [c] = await consultar(`SELECT COUNT(*) total, COUNT(DISTINCT nota) notas FROM (${base}) x`);
			return res.json({ total: n(c && c.total), notas: n(c && c.notas) });
		}
		const pedido = parseInt(req.query.limit, 10);
		const limite = pedido === -1 || !pedido ? (pedido === -1 ? LIMITE_LINHAS : 100) : Math.min(Math.max(pedido, 1), LIMITE_LINHAS);
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const linhas = await consultar(`SELECT * FROM (${base}) x ORDER BY x.data, x.nota, x.tipo_item, x.item LIMIT ${limite + 1} OFFSET ${offset}`);
		const limitado = linhas.length > limite;
		res.json({
			limitado, limite,
			data: linhas.slice(0, limite).map((l) => Object.fromEntries(Object.entries(l).map(([k, v]) => [k,
				k === 'data' ? dataIso(v) : k === 'descricao' ? texto(v) : TEXTOS_FISCAIS.includes(k) ? (v === null ? '' : String(v).trim()) : n(v)]))),
		});
	} catch (erro) {
		console.error('Informações fiscais dos produtos:', erro);
		res.status(500).json({ message: 'Erro ao montar as informações fiscais dos produtos.' });
	}
};

/* ------------------------------------------------------------------ POST /faturamentos/impostos_xml */

const MAX_ARQUIVOS = 50;
const MAX_TAMANHO = 5 * 1024 * 1024;

/**
 * Corpo: { arquivos: [{ nome, conteudo }] } (texto dos XML). ?simular=1 só confere (localiza as notas sem gravar).
 * Todas as notas encontradas são atualizadas numa única transação (se uma gravação falhar, nenhuma é alterada).
 * Resposta: { atualizadas, resumo: [{ arquivo, situacao: atualizada|encontrada|nao_encontrada|chave_invalida|invalido|repetido, mensagem, nota, avisos }] }.
 */
module.exports.impostosXml = async function (req, res) {
	try {
		if (!(await exigir(req, res, 'xml', 'atualizar os impostos via XML'))) return;
		const arquivos = Array.isArray(req.body && req.body.arquivos) ? req.body.arquivos : [];
		if (!arquivos.length) return res.status(422).json({ message: 'Selecione um ou mais arquivos XML da NF-e.' });
		if (arquivos.length > MAX_ARQUIVOS) return res.status(422).json({ message: `Envie no máximo ${MAX_ARQUIVOS} arquivos por vez.` });
		const simular = req.query.simular === '1';

		const resumo = [];
		const porChave = new Map();
		for (const a of arquivos) {
			const nome = String((a && a.nome) || 'arquivo.xml').slice(0, 200);
			const conteudo = String((a && a.conteudo) || '');
			if (conteudo.length > MAX_TAMANHO) { resumo.push({ arquivo: nome, situacao: 'invalido', mensagem: 'O arquivo passou de 5 MB.' }); continue; }
			let nfe;
			try {
				nfe = impostosXml.extrairNfe(conteudo);
			} catch (e) {
				resumo.push({ arquivo: nome, situacao: 'invalido', mensagem: e.message });
				continue;
			}
			if (!nfe.autorizada) {
				resumo.push({ arquivo: nome, situacao: 'chave_invalida', mensagem: 'Chave da NF-e não encontrada no XML (o arquivo precisa ter o protocolo de autorização).' });
				continue;
			}
			if (porChave.has(nfe.chave)) { resumo.push({ arquivo: nome, situacao: 'repetido', mensagem: `Mesma NF-e de outro arquivo (${porChave.get(nfe.chave).arquivo}).`, chave: nfe.chave }); continue; }
			const linha = { arquivo: nome, chave: nfe.chave, nfe };
			porChave.set(nfe.chave, linha);
			resumo.push(linha);
		}

		// Localiza as notas pela chave (as não visíveis ao usuário contam como não encontradas)
		const chaves = [...porChave.keys()];
		const notas = chaves.length ? await consultar(`${SQL_NOTA()} WHERE TRIM(nf.CHAVE_NFE) IN (:chaves)${await acoesFaturamento.condicao(req, 'nf')}`, { chaves }) : [];
		const notaPorChave = new Map(notas.map((x) => [String(x.chave_nfe || '').trim(), x]));
		for (const linha of porChave.values()) {
			const nota = notaPorChave.get(linha.chave);
			if (!nota) { linha.situacao = 'nao_encontrada'; linha.mensagem = 'Nenhum faturamento com esta chave (ou a nota é de uma empresa não liberada para você).'; continue; }
			linha.nota = { codigo: nota.codigo, numero: nota.numero, serie: nota.serie_nome || String(nota.serie), filial: nota.filial };
			linha.registro = nota;
			linha.situacao = simular ? 'encontrada' : 'pendente';
		}

		const pendentes = [...porChave.values()].filter((l) => l.situacao === 'pendente');
		const logs = [];
		if (pendentes.length) {
			await principal.transaction(async (transaction) => {
				const opcoes = { transaction };
				for (const linha of pendentes) {
					const codigo = linha.registro.codigo;
					const campos = impostosXml.camposDaAtualizacao(linha.nfe);
					const nomesCab = Object.keys(campos.cabecalho);
					const [antes] = await consultar(`SELECT ${nomesCab.join(', ')} FROM ${PRI()}.cad_nf WHERE CODIGO = :codigo FOR UPDATE`, { codigo }, opcoes);
					await principal.query(`UPDATE ${PRI()}.cad_nf SET ${nomesCab.map((c) => `${c} = :${c}`).join(', ')} WHERE CODIGO = :codigo`,
						{ replacements: { ...campos.cabecalho, codigo }, transaction });
					const avisos = [];
					let itensAlterados = 0;
					for (const item of campos.itens) {
						const r1 = await estoque.atualizarFiscalItemFaturamento({ faturamento: codigo, item: item.item, campos: item.produto }, opcoes);
						const tri = Object.keys(item.tributos);
						const [r2x] = await principal.query(`UPDATE ${PRI()}.mvto_tributos SET ${tri.map((c) => `${c} = :${c}`).join(', ')}
							WHERE CHAVE_MVTO = :codigo AND ITEM = :item AND PROD_SERV = 'P'`, { replacements: { ...item.tributos, codigo, item: item.item }, transaction });
						const achouProduto = linhasAfetadas(r1) > 0 || (await consultar(`SELECT 1 x FROM ${PRI()}.mvto_produtos WHERE CHAVE_MVTO = :codigo AND ITEM = :item AND TIPO = 'F' LIMIT 1`, { codigo, item: item.item }, opcoes)).length > 0;
						const achouTributo = linhasAfetadas(r2x) > 0 || (await consultar(`SELECT 1 x FROM ${PRI()}.mvto_tributos WHERE CHAVE_MVTO = :codigo AND ITEM = :item AND PROD_SERV = 'P' LIMIT 1`, { codigo, item: item.item }, opcoes)).length > 0;
						if (!achouProduto) avisos.push(`Item ${item.item} do XML não existe na nota.`);
						else if (!achouTributo) avisos.push(`Item ${item.item} sem a linha de tributos na nota: só as alíquotas e CST foram atualizadas.`);
						if (achouProduto) itensAlterados += 1;
					}
					const depois = { ...antes, ...campos.cabecalho };
					linha.situacao = 'atualizada';
					linha.mensagem = `Impostos atualizados (${itensAlterados} ${itensAlterados === 1 ? 'item' : 'itens'}).`;
					linha.avisos = avisos;
					logs.push({ nota: linha.registro, antes: { ...normalizarCab(antes), itens: '' }, depois: { ...normalizarCab(depois), itens: `${itensAlterados} item(ns) atualizado(s) pelo XML` } });
				}
			});
		}

		// Log depois da transação confirmada (como manda a auditoria): o mesmo texto do desktop na tabela log
		for (const l of logs) {
			await auditoria.registrar(req, {
				tabela: 'cad_nf', entidade: 'Faturamento', registroId: l.nota.codigo, acao: 'A', rotulos: impostosXml.ROTULOS,
				antes: l.antes, depois: l.depois, descricao: `${descricaoNota(l.nota)} - impostos atualizados via XML`,
			});
			await auditoria.logDesktop(req, '5', `NOTA FISCAL ${l.nota.serie_nome || l.nota.serie}-${l.nota.numero} TEVE SEUS VALORES DE IMPOSTOS ATUALIZADOS VIA XML (MaestriaTech)`);
		}

		const saida = resumo.map((l) => ({
			arquivo: l.arquivo, situacao: l.situacao, mensagem: l.mensagem || '', chave: l.chave || '', nota: l.nota || null, avisos: l.avisos || [],
		}));
		res.json({ simulacao: simular, atualizadas: saida.filter((l) => l.situacao === 'atualizada').length, encontradas: saida.filter((l) => ['atualizada', 'encontrada'].includes(l.situacao)).length, resumo: saida });
	} catch (erro) {
		console.error('Atualizar impostos via XML:', erro);
		res.status(500).json({ message: 'Erro ao atualizar os impostos pelos XML. Nenhuma nota foi alterada.' });
	}
};

/** Linhas afetadas do UPDATE cru (mysql2 devolve [resultado, metadados]; o Sequelize repassa o resultado). */
function linhasAfetadas(r) {
	if (!r) return 0;
	if (typeof r === 'number') return r;
	return n(r.affectedRows !== undefined ? r.affectedRows : r.changedRows);
}

const normalizarCab = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, k === 'NUMERO_NF' ? String(v ?? '') : r2(v).toFixed(2)]));

module.exports.PERMISSOES = PERMISSOES;
module.exports._interno = {
	documentoEletronico, motivoSemImpressao, motivoSemDeclaracao, motivoSemEmail, montarDeclaracao, listaEmails, EMAIL_VALIDO,
	condicaoListagem, sqlInformacoesFiscais, linhasAfetadas, normalizarCab, DOCUMENTOS,
	lerTributos, // também usada pelo Espelho fiscal (controllers/contabil/espelho_fiscal.js)
};
