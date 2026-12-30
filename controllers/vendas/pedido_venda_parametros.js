const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const helper = require('../../utils/helper.util');
const modulosCliente = require('../../utils/modulos_cliente');
const contaCorrente = require('../../services/vendas/conta_corrente_vendedor/empresa');

/*
 * Parâmetros do SAX desktop que valem em Vendas > Orçamentos, Ordens de serviço e Pedidos (ORCAMENTOS.pas e
 * CadOrcamentos.pas), aplicados pela API do SAX Web:
 *
 *   sistema()                   linha de principal.parametros (só as colunas de vendas que existem no banco do cliente)
 *   empresa(filial)             linha de principal.empresas da empresa do registro (sem ela, a do CNPJ do login / primeira ativa)
 *   regrasTela(req, filial)     o que as telas precisam saber (motivo obrigatório, duplicar desabilitado, projeto, setor...)
 *   visibilidade(req, 'c')      condição SQL de PERMISSAO_FILIAL_SETOR + empresas liberadas (usuario_filial)
 *   visivel(req, registro)      a mesma regra para um registro (true/false)
 *   preencherPadroes(...)       valores iniciais de um registro novo (tipo de pedido, tabela, observações, cliente...)
 *   validar(...)                regras de gravação (tipo de pedido, contato, identificação interna, transportadora...)
 *
 * O catálogo (rótulos e explicações exibidos em Parâmetros > Parâmetros do sistema) fica em utils/parametros_catalogo.js.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });

const COLUNAS_SISTEMA = [
	'PERMISSAO_FILIAL_SETOR', 'TIPO_PEDIDO_PADRAO_ID', 'TIPO_PEDIDO_OBRIGATORIO', 'EXIGIR_CONTATO', 'EXIGIR_MIDIA', 'EXIGIR_ID_INTERNA',
	'REPET_IDINTERNA', 'TRANSPORTADOR_VENDA_OBRIGATORIO', 'MOTIVO_EXCLUIR_REPROVAR_ORC', 'ESTORNAR_PEDIDO_DESTACADO',
	'ESTORNAR_PEDIDO_PRONTA_ENTREGA', 'PERMITIR_VENDA_ABAIXO_CUSTO', 'VERIFICA_ORCAMENTO_ABERTO', 'COPIAR_OBS_CLIENTE_NO_ORCAMENTO',
	'DESABILITAR_DUPLICAR_ORCA', 'SETOR_ESTOQU_FILIAL_SELECIONADA',
];
const COLUNAS_EMPRESA = [
	'DIAS_VALIDADE_ORCAMENTO', 'CENTRO_CUSTO_OBRIGATORIO', 'PROJETO_OBRIGATORIO', 'ATIVIDADE_OBRIGATORIA', 'CLIENTE_PADRAO', 'FRETE',
	'OBSERVACOES', 'REC_PADRAO', 'TABELA_PRECO_PADRAO_ID', 'VER_CLIENTE_INATIVO', 'VER_INATIVO', 'VER_REPETIDO', 'UNIT_ZERADO', 'EXIGIR_MIDIA',
	'STATUS_SOLICITACAO_APROVACAO_ID',
];

const sim = (v) => String(v ?? '').trim().toUpperCase() === 'S';
const numero = (v) => Number(v) || 0;

// Colunas que existem no banco do cliente (bancos antigos podem não ter todas)
const cacheColunas = bancoEmpresa.porEmpresa(() => ({}));
async function existentes(tabela, colunas) {
	const cache = cacheColunas();
	if (!cache[tabela]) {
		const linhas = await consultar(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :tabela`,
			{ banco: `${P()}_principal`, tabela });
		cache[tabela] = new Set(linhas.map((l) => l.c));
	}
	return colunas.filter((c) => cache[tabela].has(c));
}

/** Parâmetros do sistema usados em vendas (uma linha; colunas ausentes ficam undefined). */
async function sistema(req) {
	if (req && req._paramVendas) return req._paramVendas;
	const cols = await existentes('parametros', COLUNAS_SISTEMA);
	const [linha] = cols.length ? await consultar(`SELECT ${cols.join(', ')} FROM ${P()}_principal.parametros LIMIT 1`) : [];
	if (req) req._paramVendas = linha || {};
	return linha || {};
}

/** Parâmetros da empresa do registro (FILIAL); sem empresa, a do CNPJ do login ou a primeira ativa. */
async function empresa(filial) {
	const cols = await existentes('empresas', COLUNAS_EMPRESA);
	const lista = cols.length ? cols.map((c) => `e.${c}`).join(', ') + ',' : '';
	if (Number(filial) > 0) {
		const [linha] = await consultar(`SELECT ${lista} e.FILIAL filial FROM ${P()}_principal.empresas e WHERE e.FILIAL = :filial`, { filial: Number(filial) });
		if (linha) return linha;
	}
	const login = await require('../../utils/parametros_cliente').empresaDoLogin().catch(() => null);
	if (!login) return {};
	const [linha] = await consultar(`SELECT ${lista} e.FILIAL filial FROM ${P()}_principal.empresas e WHERE e.FILIAL = :filial`, { filial: login.filial });
	return linha || {};
}

/**
 * Busca de setor de estoque do formulário só com os setores da empresa do registro: SETOR_ESTOQU_FILIAL_SELECIONADA
 * ligado e sem a permissão "Vendedor × setor" (050.08), como CadOrcamentos.pas (Cad.ConsultaSetor). Desligado, a busca
 * mostra os setores de todas as empresas liberadas ao usuário.
 */
async function setorDaEmpresa(req) {
	if (!sim((await sistema(req)).SETOR_ESTOQU_FILIAL_SELECIONADA)) return false;
	return !(await helper.verificarPermissao('050.08', req.userId));
}

/**
 * O que as telas de vendas precisam saber dos parâmetros. Com `filial` (formulário), também a obrigatoriedade de
 * projeto e atividade da empresa (PROJETO_OBRIGATORIO / ATIVIDADE_OBRIGATORIA, só no orçamento, como o desktop).
 */
async function regrasTela(req, filial) {
	const s = await sistema(req);
	const projetoAtivo = await modulosCliente.ativo('projeto').catch(() => false);
	const daEmpresa = filial !== undefined ? await empresa(filial) : {};
	const e = projetoAtivo ? daEmpresa : {};
	return {
		// Validade do orçamento novo em dias (0 = sem validade), para o formulário mostrar a data padrão
		dias_validade: numero(daEmpresa.DIAS_VALIDADE_ORCAMENTO),
		// Projeto e atividade no formulário só com o módulo Projetos liberado (VerificaEmpresas_liberacao('PROJETO'))
		projeto_ativo: projetoAtivo,
		projeto_obrigatorio: projetoAtivo && sim(e.PROJETO_OBRIGATORIO),
		atividade_obrigatoria: projetoAtivo && sim(e.ATIVIDADE_OBRIGATORIA),
		setor_da_empresa: await setorDaEmpresa(req),
		motivo_exclusao_reprovacao: sim(s.MOTIVO_EXCLUIR_REPROVAR_ORC),
		motivo_minimo: sim(s.MOTIVO_EXCLUIR_REPROVAR_ORC) ? 10 : 1,
		duplicar_desabilitado: sim(s.DESABILITAR_DUPLICAR_ORCA),
		// "Aprovação da conta corrente" (464.11) só aparece com a conta corrente do vendedor ligada em alguma empresa liberada
		conta_corrente_vendedor: await contaCorrente.ligada(await filiais.permitidas(req)),
		// Modalidade do frete (diferente de "Sem frete") e transportadora exigidas ao gravar a venda (ver validar)
		transportadora_obrigatoria: sim(s.TRANSPORTADOR_VENDA_OBRIGATORIO),
		visibilidade: String(s.PERMISSAO_FILIAL_SETOR || 'FILIAL').trim().toUpperCase(),
	};
}

/* ---------- visibilidade por empresa (filial) e setor ---------- */

const MODOS = ['FILIAL', 'SETOR', 'FILIAL_E_SETOR', 'FILIAL_OU_SETOR'];
async function modo(req) {
	const m = String((await sistema(req)).PERMISSAO_FILIAL_SETOR || '').trim().toUpperCase();
	return MODOS.includes(m) ? m : 'FILIAL';
}

/**
 * Condição SQL (começa com " AND ") de quem pode ver o registro, como a consulta do desktop: supervisor e acesso
 * restrito veem tudo; os demais, conforme PERMISSAO_FILIAL_SETOR — empresa liberada em Liberação de filial (ou registro
 * sem empresa) e/ou setor de estoque liberado ao vendedor (setores_vendedor, ou registro sem setor).
 */
async function visibilidade(req, a = 'c') {
	const lista = await filiais.permitidas(req);
	if (lista === null) return '';
	const m = await modo(req);
	const usuario = Number(req.userId) || 0;
	const porFilial = `(${a}.FILIAL = 0${lista.length ? ` OR ${a}.FILIAL IN (${lista.join(',')})` : ''})`;
	const porSetor = `(COALESCE(${a}.SETOR, 0) = 0 OR EXISTS (SELECT 1 FROM ${P()}_publico.setores_vendedor sx WHERE sx.COD_SETOR = ${a}.SETOR AND sx.VENDEDOR = ${usuario}))`;
	// A empresa liberada vale sempre (regra do SAX Web, CLAUDE.md "Visibilidade por empresa"); o parâmetro do desktop
	// só acrescenta a restrição por setor (SETOR e FILIAL_E_SETOR). Com FILIAL_OU_SETOR o setor não libera outra empresa.
	const comSetor = m === 'SETOR' || m === 'FILIAL_E_SETOR';
	return ` AND ${comSetor ? `(${porFilial} AND ${porSetor})` : porFilial}`;
}

/** A mesma regra para um registro já lido ({ filial, setor }). */
async function visivel(req, r) {
	const lista = await filiais.permitidas(req);
	if (lista === null) return true;
	const m = await modo(req);
	const porFilial = !Number(r.filial) || lista.includes(Number(r.filial));
	if (!porFilial) return false;
	if (m !== 'SETOR' && m !== 'FILIAL_E_SETOR') return true;
	let porSetor = !Number(r.setor);
	if (!porSetor) {
		const [x] = await consultar(`SELECT 1 ok FROM ${P()}_publico.setores_vendedor WHERE COD_SETOR = :setor AND VENDEDOR = :usuario LIMIT 1`,
			{ setor: Number(r.setor), usuario: Number(req.userId) || 0 });
		porSetor = !!x;
	}
	return porSetor;
}

/* ---------- gravação ---------- */

const DATA_VAZIA = '1899-12-30';
const somarDias = (data, dias) => {
	const d = new Date(`${data}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + dias);
	return d.toISOString().slice(0, 10);
};

/**
 * Valores iniciais de um registro novo, como o desktop preenche a tela de um orçamento novo (só o que veio vazio):
 * cliente padrão, tipo de pedido padrão, tabela de preços padrão, observações (do cliente, com COPIAR_OBS_CLIENTE_NO_ORCAMENTO,
 * ou as da empresa), tipo de recebimento padrão nas parcelas e a validade (cadastro + DIAS_VALIDADE_ORCAMENTO).
 */
async function preencherPadroes(req, { cab, parcelas, os, dataCadastro, paraLatin1 }) {
	const s = await sistema(req);
	const e = await empresa(cab.FILIAL);
	if (!numero(cab.CLIENTE) && numero(e.CLIENTE_PADRAO) > 0) cab.CLIENTE = numero(e.CLIENTE_PADRAO);
	if (!numero(cab.TIPO_PEDIDO) && numero(s.TIPO_PEDIDO_PADRAO_ID) > 0) cab.TIPO_PEDIDO = numero(s.TIPO_PEDIDO_PADRAO_ID);
	if (!numero(cab.TABELA_PRECO_ID) && numero(e.TABELA_PRECO_PADRAO_ID) > 0) cab.TABELA_PRECO_ID = numero(e.TABELA_PRECO_PADRAO_ID);
	if (!String(cab.OBSERVACOES || '').trim()) {
		let texto = '';
		if (sim(s.COPIAR_OBS_CLIENTE_NO_ORCAMENTO) && numero(cab.CLIENTE)) {
			const [c] = await consultar(`SELECT CONVERT(OBSERVACOES USING latin1) o FROM ${P()}_publico.cad_clie WHERE CODIGO = :c`, { c: numero(cab.CLIENTE) });
			texto = String((c && c.o) || '').replace(/\0/g, '').trim();
		}
		if (!texto) texto = String(e.OBSERVACOES || '').replace(/\0/g, '').trim();
		if (texto) cab.OBSERVACOES = paraLatin1(texto).slice(0, 60000);
	}
	if (numero(e.REC_PADRAO) > 0) for (const p of parcelas) if (!p.tipo_receb) p.tipo_receb = numero(e.REC_PADRAO);
	const dias = numero(e.DIAS_VALIDADE_ORCAMENTO);
	if (!os && dias > 0) cab.DATA_VALIDADE = somarDias(dataCadastro, dias);
}

/**
 * Regras de gravação (mensagens como no desktop). Recebe o cabeçalho efetivo (o gravado + o enviado), as listas
 * enviadas (null = não mexe) e as sequências já gravadas, e acrescenta em `erros`.
 *   somenteGerais: pedido aprovado (só dados gerais: contato, frete e transportadora)
 */
async function validar(req, { efetivo, codigo = 0, os, contrato = false, produtos, servicos, gravados = [], clienteMudou, somenteGerais = false }, erros) {
	const s = await sistema(req);
	const e = await empresa(efetivo.FILIAL);
	const contato = String(efetivo.CONTATO || '').trim();

	// Contato: exigido pelo parâmetro do sistema ou pelo cadastro do cliente
	if (numero(efetivo.CLIENTE)) {
		const [c] = await consultar(`SELECT EXIGIR_CONTATO ex, ATIVO ativo FROM ${P()}_publico.cad_clie WHERE CODIGO = :c`, { c: numero(efetivo.CLIENTE) }).catch(() => []);
		if (c && sim(c.ex) && !contato) erros.push('O cadastro deste cliente exige o contato: informe o contato do orçamento.');
		if (c && clienteMudou && !somenteGerais && sim(e.VER_CLIENTE_INATIVO) && String(c.ativo).toUpperCase() === 'N') erros.push('Este Cliente está Inativo!');
	}
	if (sim(s.EXIGIR_CONTATO) && !contato && !erros.some((x) => x.includes('contato'))) erros.push('Informe o contato do orçamento (exigido pelos parâmetros do sistema).');

	// Frete e transportadora (S = sem frete); a OS não tem a aba de transporte no desktop
	if (sim(s.TRANSPORTADOR_VENDA_OBRIGATORIO) && !os) {
		if (String(efetivo.FRETE || 'S') === 'S') erros.push('A transportadora é obrigatória nas vendas: escolha a modalidade do frete (não use "Sem frete").');
		else if (!numero(efetivo.TRANSPORTADORA)) erros.push('Informe a transportadora (obrigatória nas vendas).');
	}
	if (somenteGerais) return;

	if (sim(s.TIPO_PEDIDO_OBRIGATORIO) && !numero(efetivo.TIPO_PEDIDO)) erros.push('É necessário informar o Tipo de Pedido para poder gravar.');

	// Identificação interna
	const id = String(efetivo.ID_INTERNA || '').trim();
	if (!id && sim(s.EXIGIR_ID_INTERNA)) erros.push('Informe a identificação interna.');
	if (id && String(s.REPET_IDINTERNA || '').toUpperCase() === 'N') {
		const [outro] = await consultar(`SELECT CODIGO c FROM ${P()}_principal.cad_orca WHERE ID_INTERNA = :id AND CODIGO <> :codigo LIMIT 1`, { id, codigo: numero(codigo) });
		if (outro) erros.push(`A identificação interna "${id}" já está no orçamento/pedido ${outro.c}.`);
	}

	// Centro de custo (orçamentos; no desktop não vale para OS)
	if (!os && sim(e.CENTRO_CUSTO_OBRIGATORIO) && !numero(efetivo.DEPART)) erros.push('Informe o centro de custo.');

	// Projeto e atividade: a atividade precisa ser do projeto; obrigatórios só no orçamento (CadOrcamentos.pas, Tag 1)
	const projeto = numero(efetivo.ID_PROJETO);
	const atividade = numero(efetivo.ID_ATIVIDADE);
	if (atividade && !projeto) erros.push('Informe o projeto da atividade.');
	else if (atividade) {
		const [a] = await consultar(`SELECT 1 ok FROM ${P()}_publico.projeto_atividades WHERE ID_ATIVIDADE = :a AND LIG_ID_PROJETO = :p`, { a: atividade, p: projeto });
		if (!a) erros.push(`A atividade ${atividade} não é do projeto ${projeto}.`);
	}
	if (!os && !contrato && await modulosCliente.ativo('projeto').catch(() => false)) {
		if (sim(e.PROJETO_OBRIGATORIO) && !projeto) erros.push('Informe o projeto (obrigatório nos orçamentos desta empresa).');
		if (sim(e.ATIVIDADE_OBRIGATORIA) && !atividade) erros.push('Informe a atividade do projeto (obrigatória nos orçamentos desta empresa).');
	}

	// Itens: valor unitário zerado, produto inativo/repetido (só itens novos) e venda abaixo do custo
	const novos = (produtos || []).filter((p) => !gravados.some((g) => g.sequencia === p.sequencia && g.produto === p.produto));
	if (String(e.UNIT_ZERADO || '').toUpperCase() === 'N') {
		for (const p of produtos || []) if (!(p.unitario > 0)) erros.push(`O Valor Unitário deve ser maior que 0 (zero). (produto ${p.produto}, item ${p.sequencia})`);
		for (const sv of servicos || []) if (!(sv.unitario > 0)) erros.push(`O Valor Unitário deve ser maior que 0 (zero). (serviço ${sv.servico}, item ${sv.sequencia})`);
	}
	const codigos = [...new Set((produtos || []).map((p) => p.produto))].filter(Boolean);
	const cadastro = codigos.length
		? new Map((await consultar(`SELECT CODIGO c, ATIVO a, CUSTO_MEDIO cm FROM ${P()}_publico.cad_prod WHERE CODIGO IN (:codigos)`, { codigos })).map((x) => [Number(x.c), x]))
		: new Map();
	if (sim(e.VER_INATIVO)) {
		for (const p of novos) if (cadastro.get(p.produto) && String(cadastro.get(p.produto).a).toUpperCase() === 'N') erros.push(`Este Produto está Inativo! (produto ${p.produto}, item ${p.sequencia})`);
	}
	if (sim(e.VER_REPETIDO)) {
		for (const p of novos) {
			const outro = (produtos || []).find((x) => x !== p && x.produto === p.produto && x.sequencia < p.sequencia);
			if (outro) erros.push(`Este Produto já está incluso: Item ${outro.sequencia} (produto ${p.produto}).`);
		}
	}
	if (String(s.PERMITIR_VENDA_ABAIXO_CUSTO || 'S').toUpperCase() !== 'S' && produtos && produtos.length
		&& !(await helper.verificarPermissao('017.72', req.userId))) {
		for (const p of produtos) {
			const custo = numero(cadastro.get(p.produto) && cadastro.get(p.produto).cm) * p.quantidade;
			if (custo > 0 && p.bruto - p.desconto < custo - 0.005) {
				erros.push(`O produto ${p.produto} (item ${p.sequencia}) está abaixo do custo. Venda abaixo do custo exige a permissão Permitir venda abaixo do custo (017.72).`);
			}
		}
	}
}

/** Orçamentos/pedidos em aberto do cliente (VERIFICA_ORCAMENTO_ABERTO): texto informativo ou ''. */
async function avisoOrcamentoAberto(req, cliente, codigo) {
	if (!sim((await sistema(req)).VERIFICA_ORCAMENTO_ABERTO) || !numero(cliente)) return '';
	const linhas = await consultar(`
		SELECT CODIGO c, SITUACAO s FROM ${P()}_principal.cad_orca
		 WHERE CLIENTE = :cliente AND SITUACAO IN ('AI', 'AP', 'EA', 'FP') AND CODIGO <> :codigo ORDER BY CODIGO DESC LIMIT 10`,
	{ cliente: numero(cliente), codigo: numero(codigo) });
	if (!linhas.length) return '';
	const nomes = { AI: 'aprovado', AP: 'aprovado parcial', EA: 'em aberto', FP: 'faturado parcial' };
	return `Existe orçamento em aberto para o cliente: ${linhas.map((l) => `${l.c} (${nomes[l.s]})`).join(', ')}.`;
}

module.exports = {
	COLUNAS_SISTEMA, COLUNAS_EMPRESA, DATA_VAZIA, sistema, empresa, regrasTela, modo, visibilidade, visivel, preencherPadroes, validar, avisoOrcamentoAberto, sim,
};
