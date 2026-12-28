const filiais = require('../../../utils/filiais_usuario');
const helper = require('../../../utils/helper.util');
const caixa = require('../../financeiro/caixa_balcao');
const cartao = require('../../financeiro/baixa/cartao');
const dadosNota = require('../nota_saida/dados');
const regrasNota = require('../nota_saida/regras');
const c = require('../conferencia/comum');
const regras = require('./regras');
const estacao = require('./estacao');

/*
 * Contexto do SAX PDV para a empresa da estação: a estação, a transação, a série, o cliente e o vendedor iniciais, os
 * cartões, o caixa aberto do operador, os parâmetros da Venda rápida e as permissões. A tela monta tudo com isso e a
 * API confere de novo ao gravar.
 */

/**
 * Parâmetros do sistema (principal.parametros) que o SAX PDV usa. COD_PROD_VENDARAPIDA (campo de busca inicial),
 * MULT_RECEBER e BAIXAR_PARCELAS_VENDA_RAPIDA só valem no desktop: o PDV procura o código em todos os campos e baixa
 * os títulos à vista pelo serviço único de baixa (ver o catálogo de parâmetros, assunto "Vendas: Venda rápida").
 */
async function parametrosSistema(t = null) {
	const r = await c.primeira(`SELECT VENDEDOR_PRINC, PRECO_CLI, TIPO_PGTO_FILIAL_ORCAMENTO FROM ${c.PRI()}.parametros LIMIT 1`, {}, t);
	return {
		vendedor_principal: c.texto(r && r.VENDEDOR_PRINC).toUpperCase(),
		preco_cliente: c.sim(r && r.PRECO_CLI),
		tipo_pgto_filial: c.sim(r && r.TIPO_PGTO_FILIAL_ORCAMENTO, true),
	};
}

/** Empresa (principal.empresas) com os parâmetros da Venda rápida. null = não existe. */
async function empresa(filial, t = null) {
	const r = await c.primeira(`SELECT FILIAL, NOME_FANTASIA, RAZAO_SOCIAL, ATIVO, CLIENTE_PADRAO, VENDA_RAPIDA_COM_ENTER, PERMITE_ITENS_MULTIPLOS,
			ITENS_MULTIPLOS, AVISO_GARANTIA, DESCR_REFER, SEPAR_AUTO_EXPED, CONTA_PADRAO_PIX, COBR_FATURA, DECIMAL_PROD_QTDE_VENDAS
		FROM ${c.PRI()}.empresas WHERE FILIAL = :f`, { f: filial }, t);
	if (!r) return null;
	let offline = false;
	try {
		const o = await c.primeira(`SELECT PDV_VENDA_OFFLINE FROM ${c.PRI()}.empresas WHERE FILIAL = :f`, { f: filial }, t);
		offline = c.sim(o && o.PDV_VENDA_OFFLINE);
	} catch (e) {
		if (!c.colunaNaoExiste(e)) throw e;
	}
	return {
		filial: Number(r.FILIAL), nome: c.texto(r.NOME_FANTASIA) || c.texto(r.RAZAO_SOCIAL), ativa: c.texto(r.ATIVO).toUpperCase() !== 'N',
		cliente_padrao: Number(r.CLIENTE_PADRAO) || 0,
		// VendaRapida.pas: com S, o item entra assim que o código é lido (o Enter do leitor); sem S, o operador confirma a quantidade
		incluir_ao_ler: c.sim(r.VENDA_RAPIDA_COM_ENTER),
		// Multiplicador "N*código": S todos, P só com a 020.12, outro valor não aceita; ITENS_MULTIPLOS é o máximo
		itens_multiplos_modo: ['S', 'P'].includes(c.texto(r.PERMITE_ITENS_MULTIPLOS).toUpperCase()) ? c.texto(r.PERMITE_ITENS_MULTIPLOS).toUpperCase() : 'N',
		itens_multiplos: Number(r.ITENS_MULTIPLOS) || 0,
		aviso_garantia: c.sim(r.AVISO_GARANTIA),
		// Produto lido pela referência da grade: P = descrição do produto + a da referência; outro = só a da referência
		descricao_com_referencia: c.texto(r.DESCR_REFER).toUpperCase() === 'P',
		separacao_automatica: c.sim(r.SEPAR_AUTO_EXPED),
		conta_pix: Number(r.CONTA_PADRAO_PIX) || 0,
		cobrar_fatura: c.sim(r.COBR_FATURA),
		casas_quantidade: Number(r.DECIMAL_PROD_QTDE_VENDAS) || 3,
		venda_offline: offline,
	};
}

/**
 * Transação da venda: a da estação; sem ela, a primeira de saída marcada para o terminal de caixa (TERM_CAIXA) e
 * ativa, em ordem de nome (como a Venda rápida).
 */
async function transacao(filial, codigoEstacao, t = null) {
	const campos = `CODIGO, TRIM(NOME) NOME, TAB_PRECOS, GERA_FINANCEIRO, ENT_SAI, ATIVA`;
	if (codigoEstacao) {
		const r = await c.primeira(`SELECT ${campos} FROM ${c.PRI()}.transacoes WHERE CODIGO = :codigo AND FILIAL = :filial`, { codigo: codigoEstacao, filial }, t);
		if (r) return r;
	}
	return c.primeira(`SELECT ${campos} FROM ${c.PRI()}.transacoes WHERE FILIAL = :filial AND TERM_CAIXA = 'S' AND ENT_SAI = 'S' AND IFNULL(ATIVA, 'S') <> 'N'
		ORDER BY NOME LIMIT 1`, { filial }, t);
}

/**
 * Tipos de recebimento (financeiro.tip_rece) de cada espécie, pelo tPag da NFC-e (VendaRapidaConclusao: 01 dinheiro,
 * 17 PIX; 03/04 cartões); com TIPO_PGTO_FILIAL_ORCAMENTO, só os da empresa.
 */
async function tiposRecebimento(filial, porFilial, t = null) {
	const linhas = await c.consultar(`SELECT CODIGO, TRIM(TIPO_RECEBIMENTO) TPAG, FILIAL FROM ${c.P()}_financeiro.tip_rece
		WHERE ATIVO = 'S' AND TRIM(TIPO_RECEBIMENTO) IN (:tpag) ${porFilial ? 'AND FILIAL = :filial' : ''} ORDER BY FILIAL, CODIGO`,
	{ tpag: Object.values(regras.TPAG), filial }, t);
	const tipos = {};
	for (const [especie, tpag] of Object.entries(regras.TPAG)) {
		const l = linhas.find((x) => c.texto(x.TPAG) === tpag && Number(x.FILIAL) === filial) || linhas.find((x) => c.texto(x.TPAG) === tpag);
		tipos[especie] = l ? Number(l.CODIGO) : 0;
	}
	return tipos;
}

/** Cliente para a venda (o padrão da empresa ou o escolhido) com a tabela de preços e a forma de pagamento. */
async function cliente(codigo, t = null) {
	const d = await dadosNota.destinatario('C', codigo, t);
	if (!d) return null;
	const doc = c.texto(d.linha && d.linha.CPF);
	return {
		codigo: d.codigo, nome: d.nome, ativo: d.ativo, bloqueado: d.bloqueado, documento: doc, tabela: d.tabela || 0,
		forma: d.forma || 0, tipo_recebimento: d.tipoRecebimento || 0, vendedor: d.vendedor || 0, cidade: c.texto(d.cidade), estado: d.estado,
	};
}

/** Série da venda pelo documento da estação. */
function serieDaEstacao(e) {
	if (!e) return null;
	return e.documento === 'NFCE' ? e.serie_nfce : e.serie_nao_fiscal;
}

/** Permissões da tela: código → { pode, nome }. */
async function permissoes(req) {
	const r = {};
	for (const [codigo, nome] of Object.entries(regras.PERMISSOES)) r[codigo] = { pode: await c.temPermissao(req, codigo), nome };
	return r;
}

/** Empresa liberada e 020.01: base de todas as rotas do PDV. */
async function exigirAcesso(req, filial) {
	if (!filial) throw new regras.ErroPdv(422, 'campos_invalidos', 'Informe a empresa da estação.');
	if (!(await filiais.liberada(req, filial))) throw new regras.ErroPdv(403, 'empresa_nao_liberada', 'Empresa não liberada para você (Colaboradores > Liberação de filial).');
	await c.exigirPermissao(req, '020.01', 'usar a Venda rápida (MaestriaTech PDV)');
}

/** GET /pdv/contexto?empresa= */
async function contexto(req, filialQuery) {
	const filial = c.inteiro(filialQuery);
	await exigirAcesso(req, filial);
	const emp = await empresa(filial);
	if (!emp || !emp.ativa) throw new regras.ErroPdv(404, 'empresa_inexistente', `A empresa ${filial} não existe ou está inativa.`);
	const par = await parametrosSistema();
	const est = await estacao.daMaquina(req, filial);
	if (est) await estacao.registrarContato(req, est.id);
	const tr = await transacao(filial, est && est.transacao && est.transacao.codigo);
	const cli = emp.cliente_padrao ? await cliente(emp.cliente_padrao) : null;
	const vendedorCodigo = regrasNota.vendedorInicial({ parametro: par.vendedor_principal, vendedorCliente: cli && cli.vendedor, usuario: req.userId });
	const vendedor = vendedorCodigo ? { codigo: vendedorCodigo, apelido: await c.apelidoDe(vendedorCodigo) } : null;
	// DOC (NSU) do comprovante: a baixa exige com "DOC obrigatório" da empresa ou no cartão integrado à XKEY Conciliação
	const docObrigatorio = c.sim(((await c.primeira(`SELECT DOC_OBRIGATORIO FROM ${c.PRI()}.empresas WHERE FILIAL = :f`, { f: filial })) || {}).DOC_OBRIGATORIO);
	const conciliadora = await cartao.integracaoAtiva(null, filial);
	const cartoes = (await cartao.listar(null, { condicaoFilial: ` AND M.FILIAL = ${Number(filial)}` })).map((x) => ({
		codigo: Number(x.codigo), nome: c.texto(x.nome), tipo: c.texto(x.tipo) === 'D' ? 'debito' : 'credito', parcelas_padrao: Number(x.parcelas_padrao) || 1,
		exige_doc: docObrigatorio || (conciliadora && c.texto(x.integrar_conciliadora).toUpperCase() === 'S'),
	}));
	const sessao = await caixa.abertaDoUsuario(null, req.userId);
	const pixCfg = await require('./pix').resumo(emp.filial, emp.conta_pix);
	// Nextop (monitoramento do caixa): servidor, porta, caixa e a espécie de cada forma de pagamento; null = desligada
	const nextopCfg = await require('./nextop').configuracao(filial, est, sessao, { ...(await tiposRecebimento(filial, par.tipo_pgto_filial)), prazo: cli && cli.tipo_recebimento });
	const avisos = [];
	if (!est) avisos.push('Esta estação ainda não foi configurada: configure o documento, a série e o caixa (F12 > Configurar estação).');
	else if (!est.ativa) avisos.push('Esta estação está inativa.');
	if (!tr) avisos.push('A empresa não tem transação de saída para o terminal de caixa: marque uma em Cadastros > Transações (Terminal de caixa).');
	if (!emp.cliente_padrao) avisos.push('A empresa não tem cliente padrão (Empresas > Parâmetros): escolha o cliente em cada venda.');
	if (!sessao) avisos.push('Abra o caixa para vender (F12 > Abrir caixa).');
	if (nextopCfg && !nextopCfg.caixa_estacao) avisos.push('A Nextop está ativa: informe o caixa da Nextop desta estação (F12 > Configurar estação).');
	return {
		empresa: { codigo: emp.filial, nome: emp.nome },
		estacao: est, serie: serieDaEstacao(est),
		transacao: tr ? { codigo: Number(tr.CODIGO), nome: c.texto(tr.NOME), tabela: Number(tr.TAB_PRECOS) || 0 } : null,
		cliente_padrao: cli, tabela: (cli && cli.tabela) || (tr && Number(tr.TAB_PRECOS)) || 0,
		vendedor, vendedor_obrigatorio: par.vendedor_principal === 'V',
		// PIX: modo DINAMICO (cobrança no banco, confirmada sozinha), ESTATICO (QR com a chave da conta, o operador
		// confirma) ou MANUAL (sem QR); etapa 5, services/vendas/pdv/pix/
		cartoes, pix: { conta: emp.conta_pix, disponivel: !!emp.conta_pix || pixCfg.modo === 'DINAMICO', ...pixCfg },
		caixa: sessao ? { sessao: sessao.id, caixa: sessao.caixa, nome: sessao.caixa_nome, aberto_em: `${sessao.data_abertura} ${sessao.hora_abertura}` } : null,
		parametros: {
			incluir_ao_ler: emp.incluir_ao_ler, itens_multiplos_modo: emp.itens_multiplos_modo, itens_multiplos: emp.itens_multiplos,
			aviso_garantia: emp.aviso_garantia, descricao_com_referencia: emp.descricao_com_referencia, separacao_automatica: emp.separacao_automatica,
			casas_quantidade: emp.casas_quantidade, preco_cliente: par.preco_cliente,
		},
		venda_offline: emp.venda_offline && !!(est && est.venda_offline),
		nextop: nextopCfg,
		permissoes: await permissoes(req), supervisor: !!(req.restrito || helper.ehSupervisor(req.supervisor)),
		avisos,
	};
}

/**
 * GET /pdv/clientes?empresa=&busca= — cliente da venda (F2): pelo CPF/CNPJ (só dígitos) ou pelo nome (palavras em
 * qualquer ordem), só os ativos, até 20, com a cidade e se está bloqueado (a nota confere o bloqueio ao gravar).
 * `vendedor_inicial` é o vendedor da venda com esse cliente (VENDEDOR_PRINC): a estação troca junto com o cliente, sem
 * a 020.13; null = nenhum (escolher sempre).
 */
async function buscarClientes(req, query = {}) {
	const filial = c.inteiro(query.empresa);
	await exigirAcesso(req, filial);
	const busca = c.texto(query.busca);
	const digitos = busca.replace(/\D/g, '');
	const r = {};
	let cond;
	if (digitos.length >= 11 && digitos.length === busca.replace(/[\s./-]/g, '').length) {
		r.doc = digitos;
		cond = `REPLACE(REPLACE(REPLACE(REPLACE(C.CPF, '.', ''), '-', ''), '/', ''), ' ', '') = :doc`;
	} else if (/^\d+$/.test(busca)) {
		r.codigo = Number(busca);
		cond = 'C.CODIGO = :codigo';
	} else {
		const palavras = regras.palavras(busca);
		if (!palavras.length) return { clientes: [] };
		cond = palavras.map((p, i) => { r[`p${i}`] = `%${p}%`; return `C.NOME LIKE :p${i}`; }).join(' AND ');
	}
	const linhas = await c.consultar(`SELECT C.CODIGO, TRIM(C.NOME) NOME, TRIM(C.CPF) CPF, TRIM(C.CIDADE) CIDADE, TRIM(C.ESTADO) ESTADO, C.BLOQUEADO, C.VENDEDOR
		FROM ${c.PUB()}.cad_clie C WHERE IFNULL(C.ATIVO, 'S') <> 'N' AND ${cond} ORDER BY C.NOME LIMIT 20`, r);
	const par = linhas.length ? await parametrosSistema() : null;
	const iniciais = linhas.map((l) => regrasNota.vendedorInicial({ parametro: par.vendedor_principal, vendedorCliente: l.VENDEDOR, usuario: req.userId }));
	const nomes = new Map();
	for (const v of new Set(iniciais.filter(Boolean))) nomes.set(v, await c.apelidoDe(v));
	return {
		clientes: linhas.map((l, i) => ({
			codigo: Number(l.CODIGO), nome: c.texto(l.NOME), documento: c.texto(l.CPF), cidade: c.texto(l.CIDADE), estado: c.texto(l.ESTADO),
			bloqueado: c.texto(l.BLOQUEADO).toUpperCase() === 'S',
			vendedor_inicial: iniciais[i] ? { codigo: iniciais[i], apelido: nomes.get(iniciais[i]) } : null,
		})),
	};
}

/**
 * GET /pdv/vendedores?empresa= — vendedores ativos para trocar o vendedor da venda (F6). A lista vem inteira: a estação
 * procura nela sem outra consulta e continua podendo escolher sem conexão. Quem pode trocar é conferido ao gravar.
 */
async function vendedores(req, query = {}) {
	await exigirAcesso(req, c.inteiro(query.empresa));
	const linhas = await c.consultar(`SELECT CODIGO, TRIM(NOME) NOME, TRIM(APELIDO) APELIDO FROM ${c.PUB()}.cad_vend
		WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)), CODIGO`);
	return {
		vendedores: linhas.map((l) => ({
			codigo: Number(l.CODIGO), nome: c.texto(l.NOME) || c.texto(l.APELIDO), apelido: c.texto(l.APELIDO) || c.texto(l.NOME),
		})).filter((v) => v.nome),
	};
}

module.exports = { parametrosSistema, empresa, transacao, tiposRecebimento, cliente, serieDaEstacao, exigirAcesso, contexto, buscarClientes, vendedores };
