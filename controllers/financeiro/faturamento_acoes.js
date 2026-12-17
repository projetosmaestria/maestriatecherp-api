const { QueryTypes } = require('sequelize');
const nodemailer = require('nodemailer');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const fornecedorColaborador = require('../../utils/fornecedor_colaborador');
const auditoria = require('../../utils/auditoria');
const unidades = require('../../services/estoque/unidades');

/*
 * Prévia, "Mais ações" e regras de visibilidade do Gerenciador de faturamentos (consulta de notas do SAX desktop,
 * VENDAS/ConsNF.pas), com as permissões do desktop:
 *
 *   GET  /faturamentos/:id/resumo     prévia: participante, nota/NF-e, empresa, transação, valores, itens, títulos e pedidos
 *   GET  /faturamentos/:id/xml        033.20  XML da NF-e autorizada/denegada/cancelada de série própria (?tipo=cancelamento)
 *   POST /faturamentos/:id/email      033.20  envia o XML da NF-e autorizada por e-mail (SMTP fiscal da empresa)
 *
 * Visibilidade (vale para a listagem, contagens, exportação, leitura e as ações):
 *   - empresas liberadas para o usuário (utils/filiais_usuario.js);
 *   - sem 033.17 (Ver faturamentos de outros compradores/vendedores), só as notas em que o usuário é vendedor (vend_nf);
 *   - notas de fornecedor seguem a lista de fornecedores do colaborador (utils/fornecedor_colaborador.js);
 *   - sem 033.36 (Acessar todas transações), só as transações liberadas ao colaborador (transacoes_vendedor), como o
 *     desktop: sem nenhuma liberada, nenhuma nota.
 * Nota fora dessas regras responde 404.
 *
 * Parâmetro do sistema EXIBIR_NOME_CLI_FOR_GERENC (R, F, RF, FR): qual nome do cliente/fornecedor aparece
 * (R = razão social / nome, F = fantasia / apelido; RF e FR mostram os dois, nessa ordem).
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const dataIso = (v) => {
	if (!v) return null;
	const t = v instanceof Date ? v.toISOString() : String(v);
	return t.slice(0, 10) > '1900-01-01' ? t.slice(0, 10) : null;
};
const texto = (v) => (/[\p{L}\p{N}]/u.test(String(v ?? '')) ? String(v).trim() : '');

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 033 - Gerenciador de faturamentos';
const PERMISSOES = {
	outros: { codigo: '033.17', nome: 'Ver Faturamentos de outros compradores/vendedores' },
	transacoes: { codigo: '033.36', nome: 'Acessar Todas Transações' },
	registros: { codigo: '033.22', nome: 'Totalizar Registros' },
	valores: { codigo: '033.23', nome: 'Totalizar Valores' },
	nfe: { codigo: '033.20', nome: 'Nota Fiscal Eletrônica (NF-e)' },
};
const aviso = (acao, p) => `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${p.nome} (${p.codigo})</small>`;

const SITUACOES_NFE = {
	N: 'Não transmitida', T: 'Transmitida (aguardando a Receita)', R: 'Rejeitada', P: 'Pendente de transmissão',
	A: 'Autorizada', D: 'Denegada', C: 'Cancelada',
};
const SITUACOES_VENDA = { EA: 'Em aberto', RE: 'Reprovado', AI: 'Aprovado', AP: 'Aprovado parcial', FP: 'Faturado parcial', FI: 'Faturado', BM: 'Baixado', CA: 'Cancelado' };
const SITUACOES_COMPRA = { EA: 'Em aberto', AI: 'Aprovado', AP: 'Aprovado parcial', FP: 'Faturado parcial', FI: 'Finalizado', BM: 'Baixado', RE: 'Reprovado', CA: 'Cancelado' };
const TIPOS_VENDA = { 1: 'Orçamento', 2: 'Orçamento', 3: 'Ordem de serviço', 4: 'Contrato', 5: 'Devolução' };

/* ------------------------------------------------------------------ visibilidade */

/** O usuário vê as notas de outros compradores/vendedores (033.17)? Guardado no req. */
async function veOutros(req) {
	if (!req || req.restrito || req.supervisor === 'S') return true;
	if (req._fatVeOutros === undefined) req._fatVeOutros = await helper.verificarPermissao(PERMISSOES.outros.codigo, req.userId);
	return req._fatVeOutros;
}

/** O usuário vê as notas de todas as transações (033.36)? Guardado no req. */
async function veTodasTransacoes(req) {
	if (!req || req.restrito || req.supervisor === 'S') return true;
	if (req._fatVeTransacoes === undefined) req._fatVeTransacoes = await helper.verificarPermissao(PERMISSOES.transacoes.codigo, req.userId);
	return req._fatVeTransacoes;
}

/**
 * Condição SQL (começa com " AND ", ou vazia) das notas que o usuário pode ver. `alias` é a tabela cad_nf na consulta.
 * `completa: false` aplica só as empresas liberadas (painéis e dashboards que somam o faturamento).
 */
async function condicao(req, alias = 'cad_nf', { completa = true } = {}) {
	let sql = await filiais.condicao(req, `${alias}.FILIAL`);
	if (!completa) return sql;
	if (!(await veOutros(req))) {
		sql += ` AND ${alias}.CODIGO IN (SELECT vn.COD_NF FROM ${PRI()}.vend_nf vn WHERE vn.VENDEDOR = ${n(req.userId)})`;
	}
	if (!(await veTodasTransacoes(req))) {
		sql += ` AND EXISTS (SELECT 1 FROM ${PRI()}.transacoes_vendedor tv WHERE tv.VENDEDOR = ${n(req.userId)} AND tv.EMPRESA = ${alias}.FILIAL AND tv.COD_TRANSACAO = ${alias}.TRANSACAO)`;
	}
	const fornecedores = await fornecedorColaborador.condicao(req, `${alias}.CODIGO_CLI_FOR`);
	if (fornecedores) sql += ` AND (${alias}.CLI_FOR <> 'F' OR (1 = 1${fornecedores}))`;
	return sql;
}

/** Os códigos informados que o usuário pode ver (exclusão em lote, leitura). */
async function visiveis(req, codigos) {
	const lista = [...new Set((codigos || []).map(n).filter(Boolean))];
	if (!lista.length) return [];
	const linhas = await consultar(`SELECT nf.CODIGO c FROM ${PRI()}.cad_nf nf WHERE nf.CODIGO IN (:lista)${await condicao(req, 'nf')}`, { lista });
	return linhas.map((l) => n(l.c));
}

async function visivel(req, codigo) {
	return (await visiveis(req, [codigo])).length === 1;
}

/* ------------------------------------------------------------------ nome do cliente/fornecedor */

/** EXIBIR_NOME_CLI_FOR_GERENC: R (padrão), F, RF ou FR. Guardado no req. */
async function modoNome(req) {
	if (req && req._fatModoNome) return req._fatModoNome;
	const [p] = await consultar(`SELECT EXIBIR_NOME_CLI_FOR_GERENC modo FROM ${PRI()}.parametros LIMIT 1`).catch(() => []);
	const modo = ['R', 'F', 'RF', 'FR'].includes(String((p && p.modo) || '').trim()) ? String(p.modo).trim() : 'R';
	if (req) req._fatModoNome = modo;
	return modo;
}

/** Nome principal e secundário conforme o parâmetro (razão social/nome e fantasia/apelido). */
function nomes(modo, razao, fantasia) {
	const r = texto(razao);
	const f = texto(fantasia);
	const fantasiaPrimeiro = modo === 'F' || modo === 'FR';
	const principalNome = (fantasiaPrimeiro ? f || r : r || f) || '';
	const outro = fantasiaPrimeiro ? r : f;
	const secundario = (modo === 'RF' || modo === 'FR') && outro && outro !== principalNome ? outro : '';
	return { nome: principalNome, nome_secundario: secundario };
}

/** Expressão SQL do nome principal (ordenação da listagem por cliente/fornecedor). */
function sqlNome(modo, alias = 'cad_nf') {
	const fantasiaPrimeiro = modo === 'F' || modo === 'FR';
	const escolher = (razao, fantasia) => (fantasiaPrimeiro
		? `IF(${fantasia} REGEXP '[0-9A-Za-z]', TRIM(${fantasia}), TRIM(${razao}))`
		: `IF(${razao} REGEXP '[0-9A-Za-z]', TRIM(${razao}), TRIM(${fantasia}))`);
	return `(CASE WHEN ${alias}.CLI_FOR = 'F'
		THEN (SELECT ${escolher('f.RAZAO_SOCIAL', 'f.NOME_FANTASIA')} FROM ${PUB()}.cad_forn f WHERE f.CODIGO = ${alias}.CODIGO_CLI_FOR)
		ELSE (SELECT ${escolher('c.NOME', 'c.APELIDO')} FROM ${PUB()}.cad_clie c WHERE c.CODIGO = ${alias}.CODIGO_CLI_FOR) END)`;
}

/* ------------------------------------------------------------------ nota da rota */

async function notaDaRota(req, res) {
	const codigo = n(helper.verificarDecodificarPk(req.params.id));
	const [nota] = codigo ? await consultar(`
		SELECT nf.CODIGO codigo, nf.FILIAL filial, nf.SERIE serie, nf.NUMERO_NF numero, nf.CLI_FOR cli_for, nf.CODIGO_CLI_FOR codigo_cli_for,
		       nf.SITUACAO_NFE situacao_nfe, TRIM(nf.CHAVE_NFE) chave_nfe, nf.TRANSACAO transacao,
		       s.NOME serie_nome, s.MODELO modelo, s.ORIGEM serie_origem
		  FROM ${PRI()}.cad_nf nf LEFT JOIN ${PRI()}.series s ON s.CODIGO = nf.SERIE
		 WHERE nf.CODIGO = :codigo${await condicao(req, 'nf')}`, { codigo }) : [];
	if (!nota) { res.status(404).json({ message: 'Faturamento não encontrado.' }); return null; }
	return nota;
}

/** Motivo pelo qual o XML da nota não pode ser baixado/enviado ('' se pode). */
function motivoSemXml(nota, xml, envio = false) {
	if (nota.serie_origem === 'T') return 'Esta NF-e não é de emissão própria (série de terceiros): o XML fica com quem a emitiu.';
	if (envio && nota.situacao_nfe !== 'A') return 'Só é possível enviar por e-mail uma NF-e autorizada.';
	if (!['A', 'C', 'D'].includes(nota.situacao_nfe)) return 'Só é possível baixar o XML de uma NF-e autorizada, denegada ou cancelada.';
	if (!xml || !xml.nfe) return 'O XML desta NF-e não está guardado no banco de dados. Exporte-o pelo MaestriaTech desktop (pasta NF-e Emitidas) ou fale com o suporte.';
	return '';
}

async function xmlDaNota(codigo) {
	const [x] = await consultar(`SELECT LENGTH(XML_NFE) > 0 nfe, LENGTH(XML_PED_CANC) > 0 cancelamento FROM ${PRI()}.xml_fatur WHERE FATUR = :codigo ORDER BY CODIGO DESC LIMIT 1`, { codigo });
	return x ? { nfe: n(x.nfe) === 1, cancelamento: n(x.cancelamento) === 1 } : null;
}

const situacaoTitulo = (t) => {
	if (dataIso(t.data_pagamento)) return 'pago';
	if (n(t.valor_pago) > 0) return 'parcial';
	if (dataIso(t.vencimento) && dataIso(t.vencimento) < new Date().toISOString().slice(0, 10)) return 'vencido';
	return 'aberto';
};

/* ------------------------------------------------------------------ GET /faturamentos/:id/resumo */

module.exports.resumo = async function (req, res) {
	try {
		const codigo = n(helper.verificarDecodificarPk(req.params.id));
		const [nf] = codigo ? await consultar(`
			SELECT nf.CODIGO codigo, nf.FILIAL filial, nf.NUMERO_NF numero, nf.CLI_FOR cli_for, nf.CODIGO_CLI_FOR codigo_cli_for,
			       nf.SITUACAO_NFE situacao_nfe, TRIM(nf.CHAVE_NFE) chave_nfe, nf.PROTOCOLO_NFE protocolo, TRIM(nf.ULT_MOTIVO_NFE) ult_motivo,
			       nf.DATA_EMISSAO data_emissao, nf.DATA_SAIDA_ENTRADA data_saida_entrada, nf.DATA_CANCELAMENTO data_cancelamento,
			       nf.DATA_ENVIO_EMAIL_NFE data_envio_email, nf.CANCELADA cancelada, nf.PEDIDO pedido, nf.VEND1 vend1,
			       nf.TOTAL_PRODUTOS produtos, nf.TOTAL_SERVICOS servicos, nf.DESC_PROD desconto_produtos, nf.DESC_SERV desconto_servicos,
			       nf.VALOR_FRETE frete, nf.VALOR_SEGURO seguro, nf.VALOR_OUTRAS_DESPESAS outras, nf.VALOR_ICMS icms, nf.VALOR_ICMS_SUB icms_st,
			       nf.VALOR_IPI ipi, nf.VALOR_FCP fcp, nf.VALOR_FCPST fcp_st, nf.ISSQN iss, nf.TOTAL_NF total,
			       nf.SERIE serie, TRIM(s.NOME) serie_nome, s.MODELO modelo, s.ORIGEM serie_origem,
			       t.CODIGO transacao, TRIM(t.NOME) transacao_nome, t.ENT_SAI ent_sai,
			       COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) empresa_nome,
			       COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) vendedor_nome
			  FROM ${PRI()}.cad_nf nf
			  LEFT JOIN ${PRI()}.series s ON s.CODIGO = nf.SERIE
			  LEFT JOIN ${PRI()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL
			  LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = nf.FILIAL
			  LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = nf.VEND1 AND nf.VEND1 > 0
			 WHERE nf.CODIGO = :codigo${await condicao(req, 'nf')}`, { codigo }) : [];
		if (!nf) return res.status(404).json({ message: 'Faturamento não encontrado.' });

		const modo = await modoNome(req);
		const [pessoa] = nf.cli_for === 'F'
			? await consultar(`SELECT f.RAZAO_SOCIAL razao, f.NOME_FANTASIA fantasia, TRIM(f.CNPJ) documento, f.FIS_JUR fis_jur, TRIM(f.CIDADE) cidade, TRIM(f.ESTADO) estado,
				TRIM(f.email) email, TRIM(f.TELEFONE) telefone, TRIM(f.CELULAR) celular FROM ${PUB()}.cad_forn f WHERE f.CODIGO = :c`, { c: nf.codigo_cli_for })
			: await consultar(`SELECT c.NOME razao, c.APELIDO fantasia, TRIM(c.CPF) documento, c.FIS_JUR fis_jur, TRIM(c.CIDADE) cidade, TRIM(c.ESTADO) estado,
				TRIM(COALESCE(NULLIF(TRIM(c.EMAIL_FISCAL), ''), c.EMAIL)) email, TRIM(c.EMAIL_FISCAL) email_fiscal, TRIM(c.TELEFONE_COM) telefone, TRIM(c.CELULAR) celular
				FROM ${PUB()}.cad_clie c WHERE c.CODIGO = :c`, { c: nf.codigo_cli_for });

		const [itens, [qtdItens], servicos, titulosBrutos, pedidosNf, xml] = await Promise.all([
			// Quantidade, unidade e unitário na unidade do documento (mvto_produtos guarda a quantidade na unidade base)
			consultar(`SELECT m.PRODUTO produto, COALESCE(NULLIF(TRIM(p.DESCRICAO), ''), CONCAT('Produto ', m.PRODUTO)) descricao,
				${unidades.sql.colunasItem('m')}, m.TOTAL total, NULLIF(m.SETOR, 0) setor, TRIM(st.NOME) setor_nome
				FROM ${PRI()}.mvto_produtos m LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = m.PRODUTO
				LEFT JOIN ${PRI()}.setores st ON st.CODIGO = m.SETOR AND m.SETOR > 0
				WHERE m.CHAVE_MVTO = :codigo AND m.TIPO = 'F' ORDER BY m.TOTAL DESC, m.ITEM LIMIT 6`, { codigo }),
			consultar(`SELECT COUNT(*) itens FROM ${PRI()}.mvto_produtos m WHERE m.CHAVE_MVTO = :codigo AND m.TIPO = 'F'`, { codigo }),
			consultar(`SELECT m.SERVICO servico, COALESCE(CONVERT(NULLIF(TRIM(x.APLICACAO), '') USING utf8mb4), CONVERT(NULLIF(TRIM(m.COMPLEMENTO), '') USING utf8mb4), CONCAT('Servico ', m.SERVICO)) descricao,
				m.QUANTIDADE quantidade, m.TOTAL total
				FROM ${PRI()}.mvto_servicos m LEFT JOIN ${PUB()}.cad_serv x ON x.CODIGO = m.SERVICO
				WHERE m.CHAVE_MVTO = :codigo ORDER BY m.TOTAL DESC LIMIT 4`, { codigo }).catch(() => []),
			consultar(`SELECT CODIGO codigo, PARCELA parcela, TRIM(DOCUMENTO) documento, VALOR valor, VENCIMENTO vencimento, VALOR_PAGO valor_pago, DATA_PGTO data_pagamento
				FROM ${FIN()}.${nf.ent_sai === 'S' ? 'ct_receb' : 'ct_pagar'} WHERE CHAVE_MVTO = :codigo ORDER BY VENCIMENTO, PARCELA, CODIGO LIMIT 120`, { codigo }),
			consultar(`SELECT PEDIDO pedido, COMP_VEND tipo FROM ${PRI()}.pedidos_nf WHERE NF = :codigo ORDER BY CODIGO`, { codigo }),
			xmlDaNota(codigo),
		]);

		// Pedidos de origem: pedidos_nf (V = venda/orçamento, C = compra) ou, sem eles, o pedido gravado na nota
		let origem = pedidosNf.map((p) => ({ pedido: n(p.pedido), tipo: p.tipo === 'C' ? 'C' : 'V' })).filter((p) => p.pedido);
		if (!origem.length && n(nf.pedido) > 0) origem = [{ pedido: n(nf.pedido), tipo: nf.ent_sai === 'E' ? 'C' : 'V' }];
		const vendas = origem.filter((p) => p.tipo === 'V').map((p) => p.pedido);
		const compras = origem.filter((p) => p.tipo === 'C').map((p) => p.pedido);
		const [orcas, comps] = await Promise.all([
			vendas.length ? consultar(`SELECT CODIGO pedido, SITUACAO situacao, TIPO tipo_orca, TRIM(ID_INTERNA) id_interna, IF(DATA_PEDIDO > '1900-01-01', DATA_PEDIDO, DATA_CADASTRO) data, TOTAL_GERAL valor
				FROM ${PRI()}.cad_orca WHERE CODIGO IN (:vendas)`, { vendas }) : [],
			compras.length ? consultar(`SELECT CODIGO pedido, SITUACAO situacao, IF(DATA_PEDIDO > '1900-01-01', DATA_PEDIDO, DATA_CADASTRO) data, TOTAL_GERAL valor
				FROM ${PRI()}.cad_comp WHERE CODIGO IN (:compras)`, { compras }) : [],
		]);
		const pedidos = origem.map((p) => {
			const d = (p.tipo === 'V' ? orcas : comps).find((x) => n(x.pedido) === p.pedido);
			return {
				pedido: p.pedido, tipo: p.tipo, existe: !!d,
				descricao: p.tipo === 'C' ? 'Pedido de compra' : (d && TIPOS_VENDA[d.tipo_orca]) || 'Pedido de venda',
				situacao: d ? (p.tipo === 'C' ? SITUACOES_COMPRA : SITUACOES_VENDA)[d.situacao] || d.situacao : '',
				id_interna: d && texto(d.id_interna) ? d.id_interna : '',
				data: d ? dataIso(d.data) : null, valor: d ? r2(d.valor) : null,
			};
		});

		const titulos = titulosBrutos.map((t) => ({
			codigo: t.codigo, parcela: t.parcela, documento: t.documento || '', valor: r2(t.valor), valor_pago: r2(t.valor_pago),
			vencimento: dataIso(t.vencimento), data_pagamento: dataIso(t.data_pagamento), situacao: situacaoTitulo(t),
		}));
		const emAberto = titulos.filter((t) => t.situacao !== 'pago');

		const semXml = motivoSemXml(nf, xml);
		const semEmail = motivoSemXml(nf, xml, true);
		const p = pessoa || {};
		const nomesPessoa = nomes(modo, p.razao, p.fantasia);
		const podeNfe = await helper.verificarPermissao(PERMISSOES.nfe.codigo, req.userId);

		res.json({
			codigo: nf.codigo, numero: nf.numero, filial: nf.filial, empresa: texto(nf.empresa_nome),
			serie: { codigo: nf.serie, nome: nf.serie_nome || '', modelo: nf.modelo || '', propria: nf.serie_origem !== 'T' },
			tipo: nf.ent_sai === 'E' ? 'E' : 'S', transacao: { codigo: nf.transacao, nome: nf.transacao_nome || '' },
			nfe: {
				situacao: nf.situacao_nfe || 'N', situacao_texto: SITUACOES_NFE[nf.situacao_nfe] || SITUACOES_NFE.N,
				chave: /^\d{44}$/.test(nf.chave_nfe || '') ? nf.chave_nfe : '', protocolo: n(nf.protocolo) ? String(nf.protocolo) : '',
				motivo: texto(nf.ult_motivo), envio_email: dataIso(nf.data_envio_email),
			},
			cancelada: nf.cancelada === 'S' || nf.situacao_nfe === 'C', data_cancelamento: dataIso(nf.data_cancelamento),
			data_emissao: dataIso(nf.data_emissao), data_saida_entrada: dataIso(nf.data_saida_entrada),
			vendedor: texto(nf.vendedor_nome),
			participante: {
				tipo: nf.cli_for === 'F' ? 'F' : 'C', codigo: nf.codigo_cli_for, ...nomesPessoa,
				documento: p.documento || '', fis_jur: p.fis_jur || '', cidade: texto(p.cidade), estado: texto(p.estado),
				email: texto(p.email), telefone: texto(p.telefone), celular: texto(p.celular),
			},
			valores: {
				produtos: r2(nf.produtos), servicos: r2(nf.servicos), descontos: r2(n(nf.desconto_produtos) + n(nf.desconto_servicos)),
				frete: r2(nf.frete), seguro: r2(nf.seguro), outras: r2(nf.outras), icms: r2(nf.icms), icms_st: r2(nf.icms_st),
				ipi: r2(nf.ipi), fcp: r2(n(nf.fcp) + n(nf.fcp_st)), iss: r2(nf.iss), total: r2(nf.total),
			},
			itens: itens.map((i) => ({ produto: i.produto, descricao: i.descricao, ...unidades.camposItem(i), unitario: r2(i.unitario), total: r2(i.total), setor: i.setor ? n(i.setor) : null, setor_nome: i.setor_nome || null })),
			itens_total: n(qtdItens && qtdItens.itens),
			servicos: servicos.map((s) => ({ servico: s.servico, descricao: s.descricao, quantidade: Number(s.quantidade) || 0, total: r2(s.total) })),
			titulos: {
				tipo: nf.ent_sai === 'S' ? 'R' : 'P', lista: titulos,
				total: r2(titulos.reduce((s, t) => s + t.valor, 0)), em_aberto: r2(emAberto.reduce((s, t) => s + t.valor - t.valor_pago, 0)),
				vencidos: titulos.filter((t) => t.situacao === 'vencido').length,
			},
			pedidos,
			xml: {
				disponivel: !semXml, motivo: semXml, cancelamento: !!(xml && xml.cancelamento) && nf.situacao_nfe === 'C',
				bloqueado: !podeNfe, mensagem: podeNfe ? '' : aviso('baixar o XML ou enviar a NF-e por e-mail', PERMISSOES.nfe),
			},
			email: { pode: !semEmail, motivo: semEmail, destinatario: nf.cli_for === 'C' ? texto(p.email_fiscal) || texto(p.email) : texto(p.email) },
		});
	} catch (erro) {
		console.error('Resumo do faturamento:', erro);
		res.status(500).json({ message: 'Erro ao montar o resumo do faturamento.' });
	}
};

/* ------------------------------------------------------------------ GET /faturamentos/:id/xml */

module.exports.xml = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSOES.nfe.codigo, req.userId))) {
			return res.status(403).json({ message: aviso('baixar o XML da NF-e', PERMISSOES.nfe) });
		}
		const nota = await notaDaRota(req, res);
		if (!nota) return;
		const cancelamento = req.query.tipo === 'cancelamento';
		const [x] = await consultar(`SELECT ${cancelamento ? 'XML_PED_CANC' : 'XML_NFE'} xml FROM ${PRI()}.xml_fatur WHERE FATUR = :codigo ORDER BY CODIGO DESC LIMIT 1`, { codigo: nota.codigo });
		const motivo = motivoSemXml(nota, { nfe: !!(x && x.xml) });
		if (motivo) return res.status(422).json({ message: cancelamento && !motivo.includes('emissão própria') ? 'Não há XML de cancelamento guardado para esta NF-e.' : motivo });
		if (cancelamento && nota.situacao_nfe !== 'C') return res.status(422).json({ message: 'Esta NF-e não está cancelada.' });
		const nome = `${nota.chave_nfe || `nfe-${nota.numero}`}${cancelamento ? '-procEventoNFe' : '-nfe'}.xml`;
		res.setHeader('Content-Type', 'application/xml; charset=utf-8');
		res.setHeader('Content-Disposition', `attachment; filename="${nome}"`);
		res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
		res.send(String(x.xml));
	} catch (erro) {
		console.error('XML do faturamento:', erro);
		res.status(500).json({ message: 'Erro ao buscar o XML da NF-e.' });
	}
};

/* ------------------------------------------------------------------ POST /faturamentos/:id/email */

const EMAIL_VALIDO = /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/;

/** SMTP fiscal da empresa (Empresa > E-mail no SAX desktop), como o desktop envia a NF-e. */
async function smtpDaEmpresa(filial) {
	const [e] = await consultar(`SELECT TRIM(HOST_EMAIL) host, PORTA_EMAIL porta, TRIM(USUARIO_EMAIL) usuario, SENHA_EMAIL senha, AUTENT_EMAIL autenticar,
		TLS_FISCAL tls, TRIM(TLS_FISCAL_TIPO) tls_tipo, TRIM(NOME_EMAIL) nome, TRIM(EMAIL) email,
		COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL)) empresa
		FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial });
	if (!e || !texto(e.host)) return { erro: 'A empresa da nota não tem o servidor de e-mail configurado. Configure-o no MaestriaTech desktop (Empresa > E-mail: servidor, porta, usuário e senha) e tente de novo.' };
	const remetente = String(e.email || e.usuario || '').replace(/=/g, '@').split(/[;,]/)[0].trim();
	if (!EMAIL_VALIDO.test(remetente)) return { erro: 'O e-mail da empresa da nota não está preenchido corretamente no MaestriaTech desktop (Empresa > E-mail).' };
	const porta = n(e.porta) || 25;
	// Desktop: porta 25 sem criptografia; demais com SSL/TLS (implícito quando TLS_FISCAL_TIPO = utUseImplicitTLS ou porta 465)
	const implicito = porta === 465 || (String(e.tls).toUpperCase() === 'S' && e.tls_tipo === 'utUseImplicitTLS');
	return {
		transporte: {
			host: e.host, port: porta, secure: porta !== 25 && implicito, ignoreTLS: porta === 25,
			auth: String(e.autenticar).toUpperCase() === 'S' ? { user: e.usuario, pass: e.senha || '' } : undefined,
			tls: { rejectUnauthorized: false }, connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 60000,
		},
		de: { name: texto(e.nome) || texto(e.empresa) || remetente, address: remetente },
		empresa: texto(e.empresa),
	};
}

const escaparHtml = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

module.exports.email = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSOES.nfe.codigo, req.userId))) {
			return res.status(403).json({ message: aviso('enviar a NF-e por e-mail', PERMISSOES.nfe) });
		}
		const nota = await notaDaRota(req, res);
		if (!nota) return;

		const para = [...new Set(String((req.body && req.body.para) || '').split(/[;,\s]+/).map((t) => t.trim()).filter(Boolean))];
		const erros = [];
		if (!para.length) erros.push('Informe o e-mail do destinatário.');
		const invalidos = para.filter((e) => !EMAIL_VALIDO.test(e));
		if (invalidos.length) erros.push(`E-mail inválido: ${invalidos.join(', ')}.`);
		if (para.length > 10) erros.push('Informe no máximo 10 destinatários.');
		const mensagem = String((req.body && req.body.mensagem) || '').trim().slice(0, 2000);

		const [x] = await consultar(`SELECT XML_NFE xml FROM ${PRI()}.xml_fatur WHERE FATUR = :codigo ORDER BY CODIGO DESC LIMIT 1`, { codigo: nota.codigo });
		const motivo = motivoSemXml(nota, { nfe: !!(x && x.xml) }, true);
		if (motivo) erros.push(motivo);
		if (erros.length) return res.status(422).json({ message: erros.join(' '), erros });

		const smtp = await smtpDaEmpresa(nota.filial);
		if (smtp.erro) return res.status(422).json({ message: smtp.erro, erros: [smtp.erro] });

		const numero = String(nota.numero);
		const assunto = `NF-e nº ${numero}${smtp.empresa ? ` - ${smtp.empresa}` : ''}`;
		const corpo = `<p>Olá,</p><p>Segue em anexo o XML da NF-e nº ${escaparHtml(numero)}${nota.serie_nome ? ` (série ${escaparHtml(nota.serie_nome)})` : ''}${smtp.empresa ? `, emitida por ${escaparHtml(smtp.empresa)}` : ''}.</p>`
			+ (mensagem ? `<p style="white-space:pre-line">${escaparHtml(mensagem)}</p>` : '')
			+ (nota.chave_nfe ? `<p>Chave de acesso: <b>${escaparHtml(nota.chave_nfe)}</b><br>Consulte em <a href="https://www.nfe.fazenda.gov.br/portal/consultaRecaptcha.aspx?tipoConsulta=resumo">www.nfe.fazenda.gov.br</a>.</p>` : '');
		try {
			await nodemailer.createTransport(smtp.transporte).sendMail({
				from: smtp.de, to: para.join(', '), subject: assunto, html: corpo,
				attachments: [{ filename: `${nota.chave_nfe || `nfe-${numero}`}-nfe.xml`, content: String(x.xml), contentType: 'application/xml' }],
			});
		} catch (erroEnvio) {
			console.error('E-mail da NF-e:', erroEnvio.message);
			return res.status(502).json({ message: `O servidor de e-mail da empresa não aceitou o envio: ${erroEnvio.message}. Confira a configuração em Empresa > E-mail no MaestriaTech desktop.` });
		}

		// Como o desktop: grava a data do envio na nota e o log
		const [antes] = await consultar(`SELECT DATA_ENVIO_EMAIL_NFE d FROM ${PRI()}.cad_nf WHERE CODIGO = :codigo`, { codigo: nota.codigo });
		const hoje = new Date().toISOString().slice(0, 10);
		await principal.query(`UPDATE ${PRI()}.cad_nf SET DATA_ENVIO_EMAIL_NFE = :hoje WHERE CODIGO = :codigo`, { replacements: { hoje, codigo: nota.codigo } });
		await auditoria.registrar(req, {
			tabela: 'cad_nf', entidade: 'Faturamento', registroId: nota.codigo, acao: 'A',
			rotulos: { data_envio_email_nfe: 'Envio da NF-e por e-mail', destinatario_email: 'Destinatários do e-mail' },
			antes: { data_envio_email_nfe: dataIso(antes && antes.d) || '', destinatario_email: '' },
			depois: { data_envio_email_nfe: hoje, destinatario_email: para.join(', ') },
			descricao: `nº ${numero} (empresa ${nota.filial}, série ${nota.serie_nome || nota.serie})`,
		});
		res.json({ message: `XML da NF-e nº ${numero} enviado para ${para.join(', ')}.`, enviado_para: para, data_envio: hoje });
	} catch (erro) {
		console.error('E-mail do faturamento:', erro);
		res.status(500).json({ message: 'Erro ao enviar a NF-e por e-mail.' });
	}
};

/* ------------------------------------------------------------------ POST /faturamentos/:id/whatsapp */

/**
 * XML da NF-e autorizada para o celular do cliente pelo XKEYchat da empresa da nota (fila de envios; o DANFE em PDF não tem
 * gerador no SAX Web e continua no SAX desktop). Corpo: { mensagem }. Exige 033.20 (como o e-mail) e 1032.03.
 */
module.exports.whatsapp = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSOES.nfe.codigo, req.userId))) {
			return res.status(403).json({ message: aviso('enviar a NF-e pelo WhatsApp', PERMISSOES.nfe) });
		}
		const xk = require('../integracao/xkeychat')._interno;
		if (!(await xk.pode(req, 'enviar'))) return xk.semPermissao(res, 'enviar mensagens pelo MaestriaTech Chat', 'enviar');
		const nota = await notaDaRota(req, res);
		if (!nota) return;
		if (nota.cli_for !== 'C') return res.status(422).json({ message: 'Só é possível enviar pelo WhatsApp a NF-e de um cliente.' });
		const [x] = await consultar(`SELECT XML_NFE xml FROM ${PRI()}.xml_fatur WHERE FATUR = :codigo ORDER BY CODIGO DESC LIMIT 1`, { codigo: nota.codigo });
		const motivo = motivoSemXml(nota, { nfe: !!(x && x.xml) }, true);
		if (motivo) return res.status(422).json({ message: motivo.replace('por e-mail', 'pelo WhatsApp') });
		const xkeychat = require('../../services/integracao/xkeychat');
		if (!(await xkeychat.ativo(nota.filial))) return res.status(409).json({ message: 'O MaestriaTech Chat não está ativo para a empresa da nota (Parâmetros > Integrações > MaestriaTech Chat).' });
		const [cli] = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(CELULAR) celular, VENDEDOR vendedor FROM ${P()}_publico.cad_clie WHERE CODIGO = :c`, { c: nota.codigo_cli_for });
		if (!cli) return res.status(422).json({ message: 'Cliente da nota não encontrado.' });
		const numero = String(nota.numero);
		const mensagem = String((req.body && req.body.mensagem) || '').trim().slice(0, 2000)
			|| `Olá! Segue o XML da NF-e nº ${numero}${nota.chave_nfe ? ` (chave ${nota.chave_nfe})` : ''}.`;
		const fila = require('../../services/integracao/xkeychat_fila');
		const [r] = await fila.enfileirar([{
			empresaId: nota.filial, origem: 'nfe', registroTabela: 'cad_nf', registroId: nota.codigo, clienteId: cli.codigo, destinatario: cli.nome, telefone: cli.celular,
			texto: mensagem, opcoes: { vendedor: n(cli.vendedor) },
			arquivo: { conteudo: Buffer.from(String(x.xml), 'utf8'), nome: `${nota.chave_nfe || `nfe-${numero}`}-nfe.xml`, tipo: 'application/xml' },
		}], { usuarioId: req.userId });
		if (r.situacao !== 'PENDENTE') return res.status(r.situacao === 'BLOQUEADO' ? 409 : 422).json({ message: r.motivo });
		fila.processarAgora(r.ids);
		await auditoria.logDesktop(req, '5', `NF-E ${numero} (EMPRESA ${nota.filial}) ENVIADA PELO WHATSAPP (MaestriaTech Chat) AO CLIENTE ${cli.codigo}`);
		res.json({ message: `XML da NF-e nº ${numero} na fila de envio do MaestriaTech Chat para ${cli.nome}.`, envio: r.id });
	} catch (erro) {
		console.error('WhatsApp do faturamento:', erro);
		res.status(500).json({ message: 'Erro ao enviar a NF-e pelo WhatsApp.' });
	}
};

module.exports.condicao = condicao;
module.exports.PERMISSOES = PERMISSOES;
module.exports.aviso = aviso;
module.exports.visiveis = visiveis;
module.exports.visivel = visivel;
module.exports.modoNome = modoNome;
module.exports.nomes = nomes;
module.exports.sqlNome = sqlNome;

module.exports.smtpDaEmpresa = smtpDaEmpresa;
