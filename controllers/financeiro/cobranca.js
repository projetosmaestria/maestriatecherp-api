const Sequelize = require('sequelize');
const { Op } = Sequelize;
const ContasReceber = require('../../models/financeiro/contas_receber');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const db_financeiro = require('../../databases/sq_financeiro');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const indiceTitulo = require('../../services/financeiro/indice_titulo');
const receber = require('./contas_receber');
const filtros = require('./cobranca_filtros');

/*
 * Financeiro > Recebimentos > Cobranças (desktop: ImprimeDuplicatas.pas, menu Recebimentos > Cobranças).
 * Esta parte: a listagem dos títulos com os filtros da tela do desktop. As ações (carta de cobrança, 2ª via do boleto,
 * duplicata, recibo e alterar o tipo de recebimento) ficam em cobranca_acoes.js.
 * Gerar o boleto pela primeira vez, a remessa CNAB, o registro na API do banco e o retorno continuam no SAX desktop.
 *
 * Visibilidade como no desktop: a tela exige 113.01 (Imprimir doc. de cobrança > Acessar) e mostra os títulos das
 * empresas liberadas ao usuário (supervisor e acesso restrito veem todas).
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const FIN = () => bancoEmpresa.banco('financeiro');
const n = (v) => Number(v) || 0;

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; Cobrança &gt; 113 - Bloquetos e arquivos de remessa para cobrança';
const PERMISSAO = {
	acessar: { codigo: '113.01', funcao: 'Acessar (113.01)', acao: 'acessar as cobranças' },
	// Impressão e envio do boleto e duplicata também saem de Recebimentos (desktop: menu "Cobrança"), com as permissões do
	// menu de lá: quem não tem a 113.01 só age nos títulos que vê em Recebimentos (titulosDaSelecao)
	imprimir: { codigo: '113.01', funcao: 'Acessar (113.01)', acao: 'imprimir boletos e duplicatas', alternativas: ['102.20'] },
	enviar: { codigo: '113.01', funcao: 'Acessar (113.01)', acao: 'enviar boletos', alternativas: ['102.20', '033.20'] },
	alterarTipo: { codigo: '113.02', funcao: 'Alterar tipo de recebimentos (113.02)', acao: 'alterar o tipo de recebimento dos títulos' },
};
const CAMINHO_RECEBIMENTOS = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar (Re)Imprimir documento de cobrança (102.20)';
const aviso = (p) => `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${p.funcao}</small>${(p.alternativas || []).includes('102.20') ? `<br><b>ou</b><br><small>${CAMINHO_RECEBIMENTOS}</small>` : ''}`;

/** Responde 403 (e devolve false) quando o usuário não tem a permissão. Supervisor e acesso restrito passam. */
async function exigir(req, res, p) {
	if (await helper.verificarPermissao(p.codigo, req.userId)) return true;
	for (const alternativa of p.alternativas || []) {
		if (await helper.verificarPermissao(alternativa, req.userId)) {
			req._cobrancaPorRecebimentos = true; // sem a 113.01 vale a visibilidade do contas a receber
			return true;
		}
	}
	res.status(403).json({ message: aviso(p), permissao: p.codigo });
	return false;
}

const SITUACOES = {
	// Pendentes (desktop): sem valor recebido e fora de perdido, caução e cartório
	pendentes: "(IFNULL(ct_receb.VALOR_PAGO, 0) <= 0 AND (ct_receb.DESCONTO IS NULL OR ct_receb.DESCONTO = 0 OR ct_receb.VALOR > ct_receb.DESCONTO)"
		+ " AND (ct_receb.INADIMPLENCIA IS NULL OR ct_receb.INADIMPLENCIA <= '1900-01-01') AND (ct_receb.CAUCAO IS NULL OR ct_receb.CAUCAO <= '1900-01-01')"
		+ " AND (ct_receb.CARTORIO IS NULL OR ct_receb.CARTORIO <= '1900-01-01'))",
	recebidos: "((ct_receb.VALOR_PAGO > 0 OR ct_receb.VALOR_PAGO <= ct_receb.DESCONTO) AND ct_receb.DATA_PGTO > '1900-01-01')",
	perdidos: "(IFNULL(ct_receb.VALOR_PAGO, 0) <= 0 AND ct_receb.INADIMPLENCIA > '1900-01-01')",
	caucao: "(ct_receb.CAUCAO > '1900-01-01' AND IFNULL(ct_receb.VALOR_PAGO, 0) <= 0)",
	cartorio: "(ct_receb.CARTORIO > '1900-01-01' AND IFNULL(ct_receb.VALOR_PAGO, 0) <= 0)",
};
const ROTULOS_SITUACAO = { pendentes: 'Pendentes', recebidos: 'Recebidos', perdidos: 'Perdidos', caucao: 'Caução', cartorio: 'Cartório' };

const ORDEM_FIXA = {
	codigo: 'CODIGO', documento: 'DOCUMENTO', parcela: 'PARCELA', num_bloqueto: 'NUM_BLOQUETO', vencimento: 'VENCIMENTO', valor: 'VALOR',
	data_lancamento: 'DATA_LANCAMENTO', data_pagamento: 'DATA_PGTO', filial: 'FILIAL', situacao: 'DATA_PGTO', data_ultima_cobranca: 'DATA_ULTIMA_COBRANCA',
};

const inteiro = (v) => {
	if (v === undefined || v === null || v === '') return null;
	const d = helper.verificarDecodificarPk(v);
	return /^\d+$/.test(String(d)) ? Number(d) : null;
};
const sn = (v) => (v === 'S' || v === 'N' ? v : '');

/** Lista de situações pedida (pendentes,recebidos,...); vazia = todas. Padrão: pendentes. */
function situacoesPedidas(q) {
	if (q.situacao === undefined || q.situacao === '') return ['pendentes'];
	if (q.situacao === 'todos') return [];
	return [...new Set(String(q.situacao).split(',').map((s) => s.trim()).filter((s) => SITUACOES[s]))];
}

/**
 * Condições da listagem (Sequelize sobre ct_receb). Devolve { condicoes, aviso } ou { erro: { status, message } }.
 * Usada pela grade, pela contagem do filtro avançado, pelas ações em lote ("todos os filtrados") e pela exportação.
 */
async function montarCondicoes(req, q) {
	const condicoes = [];
	const literal = (sql) => condicoes.push(Sequelize.literal(sql));
	const escapar = (v) => db_financeiro.escape(v);
	let aviso = null;

	// Nunca os títulos agrupados/desmembrados em outro (desktop: AGRUP_DESTINO nulo ou 0)
	literal('IFNULL(ct_receb.AGRUP_DESTINO, 0) = 0');

	const situacoes = situacoesPedidas(q);
	if (situacoes.length) literal(`(${situacoes.map((s) => SITUACOES[s]).join(' OR ')})`);

	// Empresas liberadas (pedir outra responde 403)
	const idsFiliais = await filiais.permitidas(req);
	if (q.filial !== undefined && q.filial !== '') {
		if (!(await filiais.liberada(req, q.filial))) return { erro: { status: 403, message: 'Esta empresa não está liberada para você.' } };
		condicoes.push({ filial: n(q.filial) });
	} else if (idsFiliais !== null) {
		condicoes.push({ filial: { [Op.in]: idsFiliais.length ? idsFiliais : [-1] } });
		if (!idsFiliais.length) aviso = 'Seu usuário não tem empresa liberada, por isso nenhum título aparece. Peça a um supervisor para liberar as empresas em Cadastros > Colaboradores > Liberação de filial.';
	}

	if (inteiro(q.tipo_recebimento) !== null) condicoes.push({ tipo_recebimento: inteiro(q.tipo_recebimento) });
	if (inteiro(q.cliente) !== null) condicoes.push({ cliente: inteiro(q.cliente) });
	if (inteiro(q.vendedor) !== null) condicoes.push({ vendedor: inteiro(q.vendedor) });
	if (inteiro(q.centro_custo) !== null) literal(`ct_receb.DEPART = ${inteiro(q.centro_custo)}`);

	// Localidade (cidade e UF do cadastro do cliente), como o desktop; vale quando não há um cliente escolhido
	const cidade = String(q.cidade || '').trim();
	const uf = String(q.uf || '').trim().toUpperCase();
	if (inteiro(q.cliente) === null && (cidade || /^[A-Z]{2}$/.test(uf))) {
		const partes = [];
		if (cidade) partes.push(`c.CIDADE = ${escapar(cidade)}`);
		if (/^[A-Z]{2}$/.test(uf)) partes.push(`c.ESTADO = ${escapar(uf)}`);
		literal(`ct_receb.CLIENTE IN (SELECT c.CODIGO FROM ${PUB()}.cad_clie c WHERE ${partes.join(' AND ')})`);
	}

	// Desconto de duplicatas (borderô) e ordem de faturamento
	if (inteiro(q.desconto) !== null) literal(`ct_receb.CODIGO IN (SELECT sd.COD_DUPLIC FROM ${FIN()}.sai_duplic sd WHERE sd.COD_DESC = ${inteiro(q.desconto)})`);
	if (inteiro(q.ordem_faturamento) !== null) {
		literal(`ct_receb.CHAVE_MVTO IN (SELECT f.FATUR FROM ${PRI()}.fatur_ordem f JOIN ${PRI()}.ordens_fatur o ON o.CODIGO = f.ORDEM
			WHERE o.SITUACAO = 'F' AND f.ORDEM = ${inteiro(q.ordem_faturamento)})`);
	}

	// Número da NF-e (faixa)
	const nfIni = inteiro(q.nf_inicial);
	const nfFim = inteiro(q.nf_final);
	if (nfIni !== null || nfFim !== null) {
		const faixa = [nfIni !== null ? `nf.NUMERO_NF >= ${nfIni}` : '', nfFim !== null ? `nf.NUMERO_NF <= ${nfFim}` : ''].filter(Boolean).join(' AND ');
		literal(`ct_receb.CHAVE_MVTO > 0 AND ct_receb.CHAVE_MVTO IN (SELECT nf.CODIGO FROM ${PRI()}.cad_nf nf WHERE ${faixa})`);
	}

	// Período por lançamento ou vencimento
	const dataIni = receber.dataOuVazio(q.data_inicial);
	const dataFim = receber.dataOuVazio(q.data_final);
	const colunaData = q.tipo_data === 'lancamento' ? 'DATA_LANCAMENTO' : 'VENCIMENTO';
	if (dataIni) literal(`ct_receb.${colunaData} >= ${escapar(dataIni)}`);
	if (dataFim) literal(`ct_receb.${colunaData} <= ${escapar(dataFim)}`);

	// Boleto impresso, duplicata impressa, em remessa/registrado, boleto enviado por e-mail
	if (sn(q.boleto_impresso)) literal(`ct_receb.IMPRESSO = '${sn(q.boleto_impresso)}'`);
	if (sn(q.duplicata_impressa)) literal(`ct_receb.IMPRES_DUPLIC = '${sn(q.duplicata_impressa)}'`);
	if (q.em_remessa === 'S') literal(filtros.EM_REMESSA);
	else if (q.em_remessa === 'N') literal(`NOT ${filtros.EM_REMESSA}`);
	if (q.email === 'S') literal("ct_receb.STATUS_ENVIO_EMAIL = 'ENVIADO'");
	else if (q.email === 'N') literal("(ct_receb.STATUS_ENVIO_EMAIL IS NULL OR TRIM(ct_receb.STATUS_ENVIO_EMAIL) = '')");

	// Carta de cobrança enviada hoje (pela tela) e cobrança automática enviada hoje
	if (q.carta_hoje === 'S') literal(filtros.CARTA_HOJE(false));
	else if (q.carta_hoje === 'N') literal(`NOT ${filtros.CARTA_HOJE(false)}`);
	if (q.automatica_hoje === 'S') literal(filtros.CARTA_HOJE(true));
	else if (q.automatica_hoje === 'N') literal(`NOT ${filtros.CARTA_HOJE(true)}`);

	// Desconsiderar clientes com títulos vencidos (desktop: clientes com algum título pendente vencido antes da data
	// inicial do período por vencimento, ou antes de hoje)
	if (q.sem_vencidos === 'S') {
		const corte = colunaData === 'VENCIMENTO' && dataIni ? escapar(dataIni) : 'CURDATE()';
		literal(`ct_receb.CLIENTE NOT IN (SELECT v.CLIENTE FROM ${FIN()}.ct_receb v WHERE v.VENCIMENTO < ${corte} AND v.VENCIMENTO > '1900-01-01'
			AND IFNULL(v.VALOR_PAGO, 0) <= 0 AND (v.DATA_PGTO IS NULL OR v.DATA_PGTO <= '1900-01-01') AND IFNULL(v.AGRUP_DESTINO, 0) = 0
			AND (v.INADIMPLENCIA IS NULL OR v.INADIMPLENCIA <= '1900-01-01'))`);
	}

	// Busca: código terminado em . , + - *; senão documento, bloqueto, cliente (nome, apelido, CNPJ/CPF) e valor
	const texto = String(q.texto || '').trim();
	if (texto) {
		if (['"', ',', '.', '+', '-', '*'].includes(texto.slice(-1)) && /^\d+$/.test(texto.slice(0, -1))) {
			condicoes.push({ codigo: Number(helper.verificarDecodificarPk(texto.slice(0, -1))) });
		} else {
			const termo = escapar(`%${texto}%`);
			const digitos = texto.replace(/\D/g, '');
			const partes = [`ct_receb.DOCUMENTO LIKE ${termo}`, `ct_receb.NUM_BLOQUETO LIKE ${termo}`,
				`ct_receb.CLIENTE IN (SELECT c.CODIGO FROM ${PUB()}.cad_clie c WHERE c.NOME LIKE ${termo} OR c.APELIDO LIKE ${termo}${digitos.length >= 5 ? ` OR REPLACE(REPLACE(REPLACE(c.CPF, '.', ''), '-', ''), '/', '') LIKE ${escapar(`%${digitos}%`)}` : ''})`];
			if (/^\d+$/.test(texto)) partes.push(`ct_receb.CODIGO = ${Number(texto)}`);
			const valor = texto.replace(/^R\$\s*/i, '');
			if (/^\d{1,3}(\.\d{3})*,\d{2}$|^\d+,\d{2}$/.test(valor)) partes.push(`ct_receb.VALOR = ${Number(valor.replace(/\./g, '').replace(',', '.'))}`);
			literal(`(${partes.join(' OR ')})`);
		}
	}

	// Seleção explícita (ações em lote)
	if (q.codigos) {
		const lista = String(q.codigos).split(',').map(inteiro).filter((c) => c !== null);
		condicoes.push({ codigo: { [Op.in]: lista.length ? lista : [-1] } });
	}

	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido: await filtros.permitido(req) });
			if (compilado.sql) literal(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
		} catch (erro) {
			if (erro instanceof ErroFiltro) return { erro: { status: 422, message: erro.message } };
			throw erro;
		}
	}
	return { condicoes, aviso };
}

/** Campos da cobrança acrescentados a cada título. */
const ATRIBUTOS_COBRANCA = () => [
	[Sequelize.literal('ct_receb.INADIMPLENCIA'), 'inadimplencia'],
	[Sequelize.literal('ct_receb.LINHA_DIGITAVEL'), 'linha_digitavel'],
	[Sequelize.literal('CAST(ct_receb.INSTRUCOES_BOLETO AS CHAR)'), 'instrucoes_boleto'],
	[Sequelize.literal(`IF(${filtros.EM_REMESSA}, 'S', 'N')`), 'em_remessa_registrado'],
	[Sequelize.literal('ct_receb.DATA_REGISTRO_BOLETO_API'), 'data_registro_api'],
	[Sequelize.literal('ct_receb.STATUS_ENVIO_EMAIL'), 'status_envio_email'],
	[Sequelize.literal('ct_receb.DATA_ENVIO_BOLETO_EMAIL'), 'data_envio_boleto_email'],
	[Sequelize.literal('ct_receb.DATA_ULTIMA_COBRANCA'), 'data_ultima_cobranca'],
];

/** E-mail e celular de cobrança dos clientes (desktop: EMAIL_C, senão EMAIL; CELULAR para o WhatsApp). */
async function contatosClientes(lista) {
	const ids = [...new Set(lista.map((t) => n(t.cliente)).filter((v) => v > 0))];
	if (!ids.length) return new Map();
	const linhas = await db_financeiro.query(`SELECT CODIGO codigo, TRIM(EMAIL) email, TRIM(EMAIL_C) email_c, TRIM(CELULAR) celular
		FROM ${PUB()}.cad_clie WHERE CODIGO IN (:ids)`, { replacements: { ids }, type: Sequelize.QueryTypes.SELECT });
	return new Map(linhas.map((c) => [Number(c.codigo), c]));
}

const dataIso = (d) => receber.dataOuVazio(d) || null;

function formatar(t, comp, contatos, bancos = new Map()) {
	const base = receber.formatarTitulo(t, comp);
	const c = contatos.get(n(t.cliente)) || {};
	const email = String(c.email_c || '').includes('@') ? c.email_c : (c.email || '');
	return {
		...base,
		data_ultima_cobranca: dataIso(t.data_ultima_cobranca),
		contato: { email, celular: c.celular || '' },
		boleto_banco: filtros.boletoBanco(bancos.get(n(t.codigo))),
		cobranca: {
			com_boleto: !!(String(t.linha_digitavel || '').replace(/\D/g, '').length >= 44 || String(t.num_bloqueto || '').trim()),
			linha_digitavel: !!String(t.linha_digitavel || '').replace(/\D/g, '').length,
			boleto_impresso: t.impresso === 'S',
			duplicata_impressa: t.impres_duplic === 'S',
			em_remessa: t.em_remessa_registrado === 'S',
			registrado_api: !!t.data_registro_api,
			email_enviado: String(t.status_envio_email || '').trim() === 'ENVIADO',
			data_envio_email: dataIso(t.data_envio_boleto_email),
		},
	};
}

/** GET /cobranca/filtros */
module.exports.filtros = (req, res) => filtros.catalogo(req, res);

/** GET /cobranca — títulos com os filtros da tela, total e soma dos valores. */
module.exports.index = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSAO.acessar))) return;
		const q = req.query;
		const montado = await montarCondicoes(req, q);
		if (montado.erro) return res.status(montado.erro.status).json({ message: montado.erro.message, erros: [montado.erro.message] });
		const where = { [Op.and]: montado.condicoes };

		if (q.somente_total === '1') return res.json({ total: await ContasReceber.count({ where }), aviso: montado.aviso });

		const offset = parseInt(q.offset, 10) || 0;
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		let campo = 'vencimento';
		let ordem = 'asc';
		if (q.ordem) {
			try {
				const o = JSON.parse(q.ordem);
				const item = Array.isArray(o) ? o[0] : o;
				if (item && item.campo) campo = String(item.campo);
				if (item && item.ordem) ordem = String(item.ordem);
			} catch (e) { /* ordem inválida: mantém a padrão */ }
		}
		const catalogo = filtros.colunas();
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
		const direcao = String(ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		let ordenacao;
		if (campo === 'cliente') ordenacao = [[Sequelize.literal(`(SELECT c.NOME FROM ${PUB()}.cad_clie c WHERE c.CODIGO = ct_receb.CLIENTE)`), direcao]];
		else if (extras.includes(campo)) ordenacao = [[Sequelize.literal(`\`col_${campo}\``), direcao]];
		else ordenacao = [[Sequelize.literal(`ct_receb.${ORDEM_FIXA[campo] || 'VENCIMENTO'}`), direcao]];
		// Desempate como o desktop: vencimento e cliente
		ordenacao.push([Sequelize.literal('ct_receb.CLIENTE'), 'ASC'], [Sequelize.literal('ct_receb.CODIGO'), direcao]);

		const opcoes = {
			where, order: ordenacao, raw: true,
			attributes: { include: [...ATRIBUTOS_COBRANCA(), ...extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`])] },
		};
		if (limit !== -1) { opcoes.offset = offset; opcoes.limit = limit > 0 ? Math.min(limit, 1000) : 100; }

		const [linhas, total, soma] = await Promise.all([
			ContasReceber.findAll(opcoes),
			ContasReceber.count({ where }),
			ContasReceber.findOne({ where, raw: true, attributes: [[Sequelize.literal('IFNULL(SUM(ct_receb.VALOR), 0)'), 'valor']] }),
		]);
		const [comp, contatos, bancos, cobrancaRegistrada, correcao] = await Promise.all([receber.complementos(linhas), contatosClientes(linhas), filtros.boletosNoBanco(linhas.map((t) => t.codigo)), filtros.cobrancaRegistradaEmUso(), indiceTitulo.marcas('R', linhas.map((t) => t.codigo))]);
		res.json({
			total,
			valor_total: Math.round(n(soma && soma.valor) * 100) / 100,
			data: linhas.map((t) => ({ ...formatar(t, comp, contatos, bancos), ...correcao.titulos.get(n(t.codigo)) })),
			aviso: montado.aviso,
			nome_exibido: (await receber.parametroSistema('EXIBIR_NOME_CLI_FOR')) === 'F' ? 'F' : 'R',
			// Cobrança registrada pelo SAX Web em uso na empresa (convênio ativo ou boletos já registrados): a tela mostra as ações no banco
			cobranca_registrada: cobrancaRegistrada,
			// Atualização pelo índice financeiro ligada (parâmetro do sistema): a tela mostra as ações de índice
			usa_indice: correcao.usa_indice,
		});
	} catch (erro) {
		console.error('Erro ao listar as cobranças:', erro);
		res.status(500).json({ message: 'Erro ao carregar os títulos da cobrança.' });
	}
};

/** Dos códigos, os títulos que o usuário pode usar: empresas liberadas e, sem a 113.01, a visibilidade do contas a receber. */
async function titulosVisiveis(req, lista) {
	if (!lista.length) return [];
	const linhas = await ContasReceber.findAll({ where: { codigo: { [Op.in]: lista } }, raw: true, attributes: { include: ATRIBUTOS_COBRANCA() } });
	const permitidas = await filiais.permitidas(req);
	const acesso = req._cobrancaPorRecebimentos ? await receber.acessoRecebimentos(req) : null;
	return linhas.filter((t) => (permitidas === null || permitidas.includes(n(t.filial))) && (!acesso || receber.tituloLiberado(acesso, t)));
}

/**
 * Títulos das ações em lote: os códigos informados (até `limite`), conferidos com a empresa liberada e com os filtros
 * da tela. Devolve { titulos } ou responde o erro e devolve null.
 */
async function titulosDaSelecao(req, res, codigos, limite = 500) {
	const lista = [...new Set((Array.isArray(codigos) ? codigos : String(codigos || '').split(',')).map(inteiro).filter((c) => c !== null && c > 0))];
	if (!lista.length) { res.status(422).json({ message: 'Selecione ao menos um título.' }); return null; }
	if (lista.length > limite) { res.status(422).json({ message: `Selecione no máximo ${limite} títulos por vez.` }); return null; }
	const liberados = await titulosVisiveis(req, lista);
	if (liberados.length !== lista.length) { res.status(404).json({ message: 'Algum título selecionado não foi encontrado ou é de uma empresa não liberada para você.' }); return null; }
	// Na ordem da seleção
	const porCodigo = new Map(liberados.map((t) => [n(t.codigo), t]));
	return lista.map((c) => porCodigo.get(c));
}

/** Títulos pelos códigos, com os campos da cobrança (rotinas sem requisição, ex.: cobrança automática do XKEYchat). */
async function titulosPorCodigo(codigos) {
	const lista = [...new Set((codigos || []).map(inteiro).filter((c) => c !== null && c > 0))];
	if (!lista.length) return [];
	const linhas = await ContasReceber.findAll({ where: { codigo: { [Op.in]: lista } }, raw: true, attributes: { include: ATRIBUTOS_COBRANCA() } });
	const porCodigo = new Map(linhas.map((t) => [n(t.codigo), t]));
	return lista.map((c) => porCodigo.get(c)).filter(Boolean);
}

module.exports.titulosPorCodigo = titulosPorCodigo;
module.exports.PERMISSAO = PERMISSAO;
module.exports.exigir = exigir;
module.exports.aviso = aviso;
module.exports.titulosDaSelecao = titulosDaSelecao;
module.exports.titulosVisiveis = titulosVisiveis;
module.exports.contatosClientes = contatosClientes;
module.exports.ROTULOS_SITUACAO = ROTULOS_SITUACAO;
module.exports._interno = { montarCondicoes, situacoesPedidas };
