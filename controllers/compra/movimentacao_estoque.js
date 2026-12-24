const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const contexto = require('../../utils/contexto_requisicao');
const bancoEmpresa = require('../../utils/banco_empresa');
const unidadesEstoque = require('../../services/estoque/unidades');
const pedidosVenda = require('../../services/estoque/pedidos_venda');
const colunasGrid = require('../../utils/colunas_grid');
const { compilar } = require('../../utils/filtro_avancado');
const filtros = require('./movimentacao_estoque_filtros');

/*
 * Compras > Movimentação de estoque (somente consulta): painel com a posição do estoque (atual e real),
 * a posição por produto e as movimentações do período (mvto_produtos).
 *
 * Estoque atual = prod_setor.ESTOQUE (saldo oficial; a soma dos movimentos não fecha com ele em parte dos
 * produtos porque o histórico antigo não está em mvto_produtos).
 * Estoque real = fórmula de Parâmetros (parametros.FORMULA_ESTOQUE_REAL), com as mesmas regras de
 * services/compras/setor.js::getEstoqueReal, mas calculada de uma vez para todos os produtos dos setores.
 * Quantidades na unidade base do produto (a de fator 1): mvto_produtos.QUANTIDADE já está nela (o desktop grava
 * quantidade do documento × fator); a quantidade do documento é QUANTIDADE / FATOR_QTDE (services/estoque/unidades.js).
 * O saldo de prod_setor fica na unidade do setor (padrão de entrada): ESTOQUE × FATOR_QTDE da linha; linha com fator
 * zerado usa o fator da unidade ligada a ela (ou 1), como a gravação do desktop (AjustEstSetor). A posição pode ser
 * exibida na unidade base, de entrada ou de saída (filtro unidade = base | entrada | saida), como o "Exibir unidade"
 * do relatório de estoque do desktop; os totais do painel somam as quantidades já convertidas de cada produto.
 *
 * Seleção na grid (caixas da 1ª coluna): produtos=1,2,3 filtra vários produtos (painel e as duas listagens; botão
 * "Ver movimentações (n)" da tela) e codigos=a,b,c restringe a listagem aos registros marcados (exportar
 * selecionados): na posição por produto são códigos de produto; nas movimentações, mvto_produtos.CODIGO.
 */

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Estoque > Relatórios
const PERMISSAO_CONSULTAR = '051.01'; // 051 - Produtos nos setores > Consultar (a exportação, 051.02, é conferida no front)
const PERMISSAO_CUSTOS = '009.11';    // 009 - Cadastro de produtos > Visualizar custos
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Estoque &gt; 051 - Produtos nos setores';

const PRINCIPAL = () => '`' + bancoEmpresa.prefixo() + '_principal`';
const PUBLICO = () => '`' + bancoEmpresa.prefixo() + '_publico`';
const PRODUCAO = () => '`' + bancoEmpresa.prefixo() + '_producao`';

// mvto_produtos.TIPO
const TIPOS = {
	F: 'Faturamento', A: 'Acerto de estoque', B: 'Balanço', I: 'Inventário', C: 'Corretor de estoque',
	T: 'Transferência', Q: 'Requisição', R: 'Requerimento', E: 'Expedição', J: 'Ajuste de empenho',
	P: 'Produção (produto acabado)', PU: 'Produção (utilizado)', PP: 'Produção (perdido)', PED: 'Produção (perda)',
	PSD: 'Produção (substituído)', PST: 'Produção (substituto)', ORIGEM: 'Produto de origem',
};

// Unidade em que a posição é exibida: base (fator 1, padrão), padrão de entrada ou padrão de saída do produto
const UNIDADES_EXIBICAO = { base: 'Unidade base (fator 1)', entrada: 'Unidade padrão de entrada', saida: 'Unidade padrão de saída' };

const SITUACOES = ['', 'todos', 'positivo', 'negativo', 'zerado', 'real_negativo', 'abaixo_minimo', 'movimentados'];

// Saldo a receber/entregar do item de pedido na unidade base (mesma conta para compra, venda e ordem de serviço)
const qtdPedido = pedidosVenda.quantidadeAEntregar;

/*
 * Componentes da fórmula do estoque real (marcações de Parâmetros no desktop). Cada consulta devolve
 * (produto, qtd) somando os setores escolhidos; :setores e o filtro de produto entram em todas.
 */
const COMPONENTES = [
	{
		chave: 'estoque_geral', tokens: ['funEstoqueGeral', 'funEstoqueAtual'], sinal: 1, nome: 'Estoque atual',
		descricao: 'Estoque atual dos setores',
		// FATOR_QTDE zerado em parte das linhas: vale o fator da unidade ligada ao setor (ou 1), como o AjustEstSetor
		// do desktop ao gravar (a consulta de estoque do desktop multiplica por 0 e mostra essas linhas zeradas)
		sql: (p) => `SELECT ps.PRODUTO produto, SUM(${unidadesEstoque.sql.saldoBase('ps', 'ups')}) qtd
			FROM ${PRINCIPAL()}.prod_setor ps
			LEFT JOIN ${PUBLICO()}.unid_prod ups ON ups.CODIGO = ps.ID_UNID_PROD
			WHERE ps.LIG_COD_REFERENCIA = 0 AND ps.SETOR IN (:setores)${p('ps.PRODUTO')}
			GROUP BY ps.PRODUTO`,
	},
	{
		chave: 'compra', tokens: ['funProdCompra'], sinal: 1, nome: 'Pedido de compra',
		descricao: 'Saldo a receber dos pedidos de compra aprovados',
		sql: (p) => `SELECT PC.PRODUTO produto, SUM(${qtdPedido('PC')}) qtd
			FROM ${PRINCIPAL()}.cad_comp CC
			JOIN ${PRINCIPAL()}.pro_comp PC ON PC.ORDEM = CC.CODIGO
			WHERE CC.SITUACAO IN ('AI', 'AP', 'FP') AND PC.APROVADO = 'A' AND CC.SETOR IN (:setores)${p('PC.PRODUTO')}
			GROUP BY PC.PRODUTO`,
	},
	{
		chave: 'montagem', tokens: ['funAcabEmMont'], sinal: 1, nome: 'Montagem (produto acabado)',
		descricao: 'Quantidade a produzir dos lotes de montagem abertos',
		sql: (p) => `SELECT PL.PRODUTO produto, SUM(PL.QTDE - PL.PRODUZIDO) qtd
			FROM ${PRINCIPAL()}.pro_lote PL
			JOIN ${PRINCIPAL()}.cad_lote L ON L.CODIGO = PL.LOTE
			WHERE L.SITUACAO = 'A' AND L.ORIGEM IN (:setores)${p('PL.PRODUTO')}
			GROUP BY PL.PRODUTO`,
	},
	{
		chave: 'venda', tokens: ['funProdVenda'], sinal: -1, nome: 'Pedido de venda',
		descricao: 'Saldo a entregar dos pedidos aprovados',
		// Regra (MONT_FATUR, item em produção, TIPO 5) em services/estoque/pedidos_venda.js (também no Relatório de estoque e entrega futura)
		sql: (p) => `SELECT PO.PRODUTO produto, SUM(${qtdPedido('PO')} * ${pedidosVenda.sinal('CO')}) qtd
			FROM ${PRINCIPAL()}.cad_orca CO
			JOIN ${PRINCIPAL()}.pro_orca PO ON PO.ORCAMENTO = CO.CODIGO
			${pedidosVenda.joinEmpresa(PRINCIPAL())}
			WHERE ${pedidosVenda.condicaoItemAberto()}
				AND CO.SETOR IN (:setores)${p('PO.PRODUTO')}
			GROUP BY PO.PRODUTO`,
	},
	{
		chave: 'ordem_servico', tokens: ['funProdOrdemServico'], sinal: -1, nome: 'Ordem de serviço aprovada',
		descricao: 'Produtos das ordens de serviço aprovadas e ainda em aberto',
		sql: (p) => `SELECT PO.PRODUTO produto, SUM(${qtdPedido('PO')}) qtd
			FROM ${PRINCIPAL()}.cad_orca CO
			JOIN ${PRINCIPAL()}.pro_orca PO ON PO.ORCAMENTO = CO.CODIGO
			WHERE CO.SITUACAO = 'EA' AND CO.DATA_APROV <> '0000-00-00' AND CO.TIPO = 3 AND PO.APROVADO = 'A'
				AND CO.SETOR IN (:setores)${p('PO.PRODUTO')}
			GROUP BY PO.PRODUTO`,
	},
	{
		chave: 'orcamento', tokens: ['funProdOrcamentoVenda'], sinal: -1, nome: 'Orçamento de venda',
		descricao: 'Produtos dos orçamentos em aberto',
		sql: (p) => `SELECT PO.PRODUTO produto, SUM(${qtdPedido('PO')} * IF(CO.TIPO = '5', -1, 1)) qtd
			FROM ${PRINCIPAL()}.cad_orca CO
			JOIN ${PRINCIPAL()}.pro_orca PO ON PO.ORCAMENTO = CO.CODIGO
			JOIN ${PRINCIPAL()}.setores s ON s.CODIGO = CO.SETOR
			LEFT JOIN ${PRINCIPAL()}.empresas E ON E.FILIAL = IF(CO.FILIAL > 0, CO.FILIAL, s.FILIAL)
			WHERE CO.SITUACAO = 'EA'
				AND ((COALESCE(E.MONT_FATUR, 'N') <> 'S' AND PO.APROVADO IN ('A', 'C', 'G', 'P'))
					OR (E.MONT_FATUR = 'S' AND PO.APROVADO IN ('A', 'C', 'G')))
				AND CO.SETOR IN (:setores)${p('PO.PRODUTO')}
			GROUP BY PO.PRODUTO`,
	},
	{
		chave: 'transferencia_entrada', tokens: ['funMvtoTransferenciaEnt'], sinal: 1, nome: 'Transferência a receber',
		descricao: 'Transferências em aberto com destino nos setores',
		sql: (p) => `SELECT PM.PRODUTO produto, SUM(PM.QUANTIDADE) qtd
			FROM ${PRINCIPAL()}.prod_movint PM
			JOIN ${PRINCIPAL()}.movinterno M ON M.CODIGO = PM.CODIGO
			WHERE M.SITUACAO = 'A' AND M.TIPO_MOV = 'T' AND M.DESTINO IN (:setores)${p('PM.PRODUTO')}
			GROUP BY PM.PRODUTO`,
	},
	{
		chave: 'transferencia_saida', tokens: ['funMvtoTransferenciaSai'], sinal: -1, nome: 'Transferência a enviar',
		descricao: 'Transferências em aberto com origem nos setores',
		sql: (p) => `SELECT PM.PRODUTO produto, SUM(PM.QUANTIDADE) qtd
			FROM ${PRINCIPAL()}.prod_movint PM
			JOIN ${PRINCIPAL()}.movinterno M ON M.CODIGO = PM.CODIGO
			WHERE M.SITUACAO = 'A' AND M.TIPO_MOV = 'T' AND M.ORIGEM IN (:setores)${p('PM.PRODUTO')}
			GROUP BY PM.PRODUTO`,
	},
	{
		chave: 'empenho', tokens: ['funAjusteEmpenhoProducao'], sinal: -1, nome: 'Empenho (produção)',
		descricao: 'Empenho das produções em aberto',
		sql: (p) => `SELECT PP.PRODUTO produto,
				SUM(IF(COALESCE(PP.UTILIZADO, 0) + COALESCE(PP.PERDIDO, 0) = 0, COALESCE(PP.QUANTIDADE, 0), COALESCE(PP.UTILIZADO, 0) + COALESCE(PP.PERDIDO, 0))) qtd
			FROM ${PRODUCAO()}.ajuste_empenho PP
			JOIN ${PRODUCAO()}.producoes b ON b.CODIGO = PP.PRODUCAO
			WHERE b.SITUACAO = 'A' AND PP.SETOR IN (:setores)${p('PP.PRODUTO')}
			GROUP BY PP.PRODUTO`,
	},
	{
		chave: 'sub_lote', tokens: ['funSubEmMont'], sinal: -1, nome: 'Lotes de montagem (subproduto)',
		descricao: 'Componentes ainda não montados dos lotes abertos',
		sql: (p) => `SELECT CL.SUBPRODUTO produto, SUM(CL.QUANTIDADE - CL.QTDE_MONTADA) qtd
			FROM ${PRINCIPAL()}.comp_lote CL
			JOIN ${PRINCIPAL()}.cad_lote L ON L.CODIGO = CL.LOTE
			WHERE L.SITUACAO = 'A' AND L.ORIGEM IN (:setores)${p('CL.SUBPRODUTO')}
			GROUP BY CL.SUBPRODUTO`,
	},
	{
		chave: 'sub_pedido', tokens: ['funSubEmPed'], sinal: -1, nome: 'Pedido de montagem (subproduto)',
		descricao: 'Componentes dos pedidos aprovados',
		sql: (p) => `SELECT CL.SUBPRODUTO produto,
				SUM((CL.QUANTIDADE / NULLIF(PO.QUANTIDADE * PO.FATOR_QTDE, 0)) * (${qtdPedido('PO')})) qtd
			FROM ${PRINCIPAL()}.comp_orca CL
			JOIN ${PRINCIPAL()}.pro_orca PO ON PO.ORCAMENTO = CL.ORCAMENTO AND PO.SEQUENCIA = CL.SEQUENCIA
			JOIN ${PRINCIPAL()}.cad_orca CO ON CO.CODIGO = PO.ORCAMENTO
			WHERE CO.SITUACAO IN ('AI', 'AP', 'FP') AND PO.APROVADO IN ('A', 'G', 'C', 'P')
				AND CO.SETOR IN (:setores)${p('CL.SUBPRODUTO')}
			GROUP BY CL.SUBPRODUTO`,
	},
];

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const num = (v) => Number(v) || 0;
const arred = (v) => Math.round(num(v) * 10000) / 10000;
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '';
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : null);
// Lista de códigos "1,2,3" (só números, sem repetidos; até 5.000)
const MAX_CODIGOS = 5000;
const listaCodigos = (v) => [...new Set(String(v ?? '').split(',').map((c) => c.trim()).filter((c) => /^\d{1,10}$/.test(c)).map(Number))].slice(0, MAX_CODIGOS);
// Código seguido de caractere especial ("306*", "306.", "306#") = exatamente aquele produto
// (mesma regra de helper.tratarBuscaTextoOuCodigo e do modal de produtos)
const codigoExato = (texto) => {
	const r = /^(\d+)\s*[^a-zA-Z0-9\s]$/.exec(String(texto || '').trim());
	return r ? parseInt(r[1], 10) : null;
};

async function semPermissao(req, res) {
	if (await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId)) return false;
	res.status(403).json({
		message: `Você não tem permissão para consultar a movimentação de estoque.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar Consultar (051.01)</small>`
	});
	return true;
}

/*
 * Casas decimais das quantidades exibidas (grids, indicadores, gráficos e exportação): parâmetro da empresa
 * DECIMAL_PROD_QTDE (Empresa > Parâmetros do desktop; a consulta Produtos nos setores formata o estoque com ele, pela
 * empresa do login). Aqui vale a empresa escolhida no filtro da tela ou, sem ela, a do login (a do CNPJ ou a primeira
 * ativa). Sem o parâmetro preenchido, 3 casas (como a tela mostrava antes). A tela mostra só as casas necessárias.
 */
const CASAS_PADRAO = 3;
async function casasQuantidade(f) {
	let valor = null;
	try {
		if (f.filial) {
			const [e] = await consultar(`SELECT DECIMAL_PROD_QTDE casas FROM ${PRINCIPAL()}.empresas WHERE FILIAL = :filial`, { filial: f.filial });
			valor = e ? e.casas : null;
		} else {
			const e = await require('../../utils/parametros_cliente').empresaDoLogin();
			valor = e ? e.DECIMAL_PROD_QTDE : null;
		}
	} catch (erro) { valor = null; }
	const n = valor === null || valor === undefined || valor === '' ? NaN : parseInt(valor, 10);
	return Number.isFinite(n) && n >= 0 ? Math.min(n, 7) : CASAS_PADRAO;
}

/** Fórmula do estoque real de Parâmetros, com o sinal de cada componente marcado. */
async function lerFormula() {
	let texto = '';
	try {
		const [linha] = await consultar(`SELECT FORMULA_ESTOQUE_REAL formula FROM ${PRINCIPAL()}.parametros LIMIT 1`, {});
		texto = String((linha && linha.formula) || '').replace(/\s+/g, '');
	} catch (e) { /* sem parâmetros: só o estoque geral */ }

	const sinais = {};
	for (const [, sinal, token] of texto.matchAll(/([+-]?)(fun[A-Za-z]+)/g)) sinais[token] = sinal === '-' ? -1 : 1;

	// Nesta tela o estoque real parte sempre do estoque atual e soma/subtrai as outras partes marcadas,
	// mesmo que a fórmula de Parâmetros não tenha o "Estoque Geral" (base: true)
	const componentes = COMPONENTES.map((c) => {
		if (c.chave === 'estoque_geral') return { chave: c.chave, nome: c.nome, descricao: c.descricao, sinal: 1, ativo: true, base: true };
		const token = c.tokens.find((t) => sinais[t] !== undefined);
		return { chave: c.chave, nome: c.nome, descricao: c.descricao, sinal: token ? sinais[token] : c.sinal, ativo: !!token };
	});
	return { texto, componentes };
}

/** Filtros comuns: setores (pela filial ou pelo setor escolhido), produto, tipo, entrada/saída e período. */
async function lerFiltros(q, userId) {
	const f = {
		filial: inteiro(q.filial),
		setor: inteiro(q.setor),
		produto: inteiro(q.produto),
		// Vários produtos (produtos=1,2,3) e os registros marcados na grid (codigos=..., só nas listagens)
		produtos: listaCodigos(q.produtos),
		codigos: listaCodigos(q.codigos),
		tipo: TIPOS[q.tipo] ? q.tipo : '',
		ent_sai: ['E', 'S', 'X'].includes(q.ent_sai) ? q.ent_sai : '',
		data_inicial: dataValida(q.data_inicial),
		data_final: dataValida(q.data_final) || hoje(),
		texto: String(q.texto || '').trim(),
		situacao: SITUACOES.includes(q.situacao) ? q.situacao : '',
		ativo: ['S', 'N'].includes(q.ativo) ? q.ativo : '', // cadastro do produto (só na posição por produto)
		unidade: UNIDADES_EXIBICAO[q.unidade] ? q.unidade : 'base',
		// Lote ou série (só nas movimentações): número digitado ou o código do lote (lote_serie)
		lote: String(q.lote || '').trim().slice(0, 50),
		lote_serie: inteiro(q.lote_serie),
	};
	if (!f.data_inicial) f.data_inicial = f.data_final.slice(0, 8) + '01';
	if (f.data_inicial > f.data_final) [f.data_inicial, f.data_final] = [f.data_final, f.data_inicial];

	const where = [];
	if (f.filial) where.push('FILIAL = :filial');
	if (f.setor) where.push('CODIGO = :setor');
	// Só os setores das empresas liberadas para o usuário (utils/filiais_usuario.js), com os dados da requisição atual
	const ctx = contexto.atual() || {};
	const liberadas = await require('../../utils/filiais_usuario').condicao({ userId: ctx.userId || userId, supervisor: ctx.supervisor, restrito: ctx.restrito }, 'FILIAL');
	if (liberadas) where.push(liberadas.replace(/^ AND /, ''));
	// Mesma restrição da lista de setores (services/compras/setor.js): quem não é supervisor e tem
	// setores vinculados (setores_vendedor) só enxerga esses setores
	const vinculados = await setoresDoUsuario(userId);
	if (vinculados) {
		where.push('CODIGO IN (:vinculados)');
		f.vinculados = vinculados;
	}
	const setores = await consultar(`SELECT CODIGO codigo FROM ${PRINCIPAL()}.setores${where.length ? ' WHERE ' + where.join(' AND ') : ''}`, f);
	f.setores = setores.map((s) => s.codigo);
	return f;
}

async function setoresDoUsuario(userId) {
	const ctx = contexto.atual();
	if (ctx && (ctx.restrito || helper.ehSupervisor(ctx.supervisor))) return null;
	const [usuario] = await consultar(`SELECT SUPERVISOR supervisor FROM ${PUBLICO()}.cad_vend WHERE CODIGO = :userId`, { userId: userId || 0 });
	if (!usuario || helper.ehSupervisor(usuario.supervisor)) return null;
	const linhas = await consultar(`SELECT COD_SETOR setor FROM ${PUBLICO()}.setores_vendedor WHERE VENDEDOR = :userId`, { userId });
	return linhas.length ? linhas.map((l) => l.setor) : null;
}

const filtroProduto = (f) => (coluna) => (f.produto ? ` AND ${coluna} = :produto` : '')
	+ (f.produtos && f.produtos.length ? ` AND ${coluna} IN (:produtos)` : '');

/**
 * Posição por produto: estoque atual, cada componente da fórmula e o estoque real.
 * `somenteFormula`: calcula só o estoque atual, as partes ativas da fórmula e as `extras` (chaves de COMPONENTES);
 * as demais ficam fora de `componentes`. Sem ela, todas (a Movimentação de estoque mostra cada parte).
 */
async function calcularPosicao(f, formula, { somenteFormula = false, extras = [] } = {}) {
	const produtos = new Map();
	const linha = (codigo) => {
		if (!produtos.has(codigo)) produtos.set(codigo, { produto: codigo, componentes: {} });
		return produtos.get(codigo);
	};
	if (!f.setores.length) return produtos;

	const usadas = new Set(['estoque_geral', ...extras, ...formula.componentes.filter((c) => c.ativo).map((c) => c.chave)]);
	const calcular = somenteFormula ? COMPONENTES.filter((c) => usadas.has(c.chave)) : COMPONENTES;
	const repl = { setores: f.setores, produto: f.produto, produtos: f.produtos };
	await Promise.all(calcular.map(async (c) => {
		let linhas = [];
		try {
			linhas = await consultar(c.sql(filtroProduto(f)), repl);
		} catch (erro) {
			// Cliente sem o módulo (ex.: sem o banco de produção): o componente fica zerado
			const codigo = erro && erro.original ? erro.original.code : '';
			if (!['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_BAD_DB_ERROR', 'ER_DBACCESS_DENIED_ERROR'].includes(codigo)) throw erro;
		}
		for (const l of linhas) linha(l.produto).componentes[c.chave] = num(l.qtd);
		// Produto cadastrado no setor com estoque zero também aparece (filtro "zerados")
		if (c.chave === 'estoque_geral') for (const l of linhas) linha(l.produto).no_setor = true;
	}));

	const ativos = formula.componentes.filter((c) => c.ativo);
	for (const p of produtos.values()) {
		p.estoque_atual = arred(p.componentes.estoque_geral);
		p.estoque_real = arred(ativos.reduce((s, c) => s + c.sinal * num(p.componentes[c.chave]), 0));
	}
	return produtos;
}

/** Entradas e saídas do período por produto e o saldo líquido depois do fim do período (todos os tipos). */
async function movimentosPorProduto(f) {
	if (!f.setores.length) return new Map();
	const condTipo = [f.tipo ? 'm.TIPO = :tipo' : '', f.ent_sai ? 'm.ENT_SAI = :ent_sai' : ''].filter(Boolean).join(' AND ') || '1 = 1';
	// mvto_produtos.QUANTIDADE já está na unidade base: não multiplicar pelo fator de novo
	const q = `IF(m.ENT_SAI = 'E', 1, -1) * m.QUANTIDADE`;
	// Vendas do período (faturamento de saída) com o custo médio gravado no movimento, por unidade base:
	// base do custo de venda ponderado pela quantidade. Não depende dos filtros de tipo/entrada-saída.
	const venda = `m.DATA_MVTO <= :data_final AND m.TIPO = 'F' AND m.ENT_SAI = 'S' AND m.CUSTO_MEDIO > 0`;
	const linhas = await consultar(`
		SELECT m.PRODUTO produto,
			SUM(IF(${venda}, m.QUANTIDADE, 0)) venda_quantidade,
			SUM(IF(${venda}, m.QUANTIDADE * m.CUSTO_MEDIO, 0)) venda_custo,
			SUM(IF(m.DATA_MVTO <= :data_final AND m.ENT_SAI = 'E' AND ${condTipo}, m.QUANTIDADE, 0)) entradas,
			SUM(IF(m.DATA_MVTO <= :data_final AND m.ENT_SAI = 'S' AND ${condTipo}, m.QUANTIDADE, 0)) saidas,
			SUM(IF(m.DATA_MVTO <= :data_final AND ${condTipo}, 1, 0)) movimentos,
			SUM(IF(m.DATA_MVTO <= :data_final, ${q}, 0)) liquido_periodo,
			SUM(IF(m.DATA_MVTO > :data_final, ${q}, 0)) liquido_depois
		FROM ${PRINCIPAL()}.mvto_produtos m
		WHERE m.DATA_MVTO >= :data_inicial AND m.CANCELADA = 'N' AND m.ENT_SAI IN ('E', 'S')
			AND m.SETOR IN (:setores)${filtroProduto(f)('m.PRODUTO')}
		GROUP BY m.PRODUTO`, f);
	return new Map(linhas.map((l) => [l.produto, l]));
}

/**
 * Data do último movimento de cada produto nos setores filtrados, em todo o histórico (sem o período
 * nem o tipo). Datas futuras são erro de digitação (ex.: 5202-05-02) e ficam de fora.
 */
async function ultimosMovimentos(f, codigos) {
	const mapa = new Map();
	if (!f.setores.length || !codigos.length) return mapa;
	// Poucos produtos (a página da grid): busca só eles pelo índice. Muitos: o índice de PRODUTO fica lento
	// (cerca de 18 s para 330 produtos nesta base), então agrupa a tabela inteira (cerca de 2 s) e filtra aqui
	const poucos = codigos.length <= 200;
	const linhas = await consultar(`
		SELECT m.PRODUTO produto, DATE_FORMAT(MAX(m.DATA_MVTO), '%Y-%m-%d') ultimo
		FROM ${PRINCIPAL()}.mvto_produtos m
		WHERE ${poucos ? 'm.PRODUTO IN (:codigos) AND ' : ''}m.SETOR IN (:setores) AND m.CANCELADA = 'N' AND m.ENT_SAI IN ('E', 'S')
			AND m.DATA_MVTO BETWEEN '1900-01-01' AND CURDATE()
		GROUP BY m.PRODUTO`, { codigos, setores: f.setores });
	const pedidos = new Set(codigos);
	for (const l of linhas) if (pedidos.has(l.produto)) mapa.set(l.produto, l.ultimo);
	return mapa;
}

/** Dados de cadastro dos produtos (nome, referência, unidades base/entrada/saída com o fator, mínimo e custo). */
async function cadastroProdutos(codigos) {
	const mapa = new Map();
	for (let i = 0; i < codigos.length; i += 5000) {
		const parte = codigos.slice(i, i + 5000);
		const linhas = await consultar(`
			SELECT p.CODIGO codigo, p.DESCRICAO descricao, p.NUM_ORIGINAL referencia, p.OUTRO_COD outro_cod, p.NUM_FABRICANTE codigo_barras, p.ATIVO ativo,
				p.ESTOQUE_MIN estoque_min, p.ESTOQUE_MAX estoque_max, p.CUSTO_MEDIO custo_medio, g.NOME grupo_nome,
				COALESCE((SELECT u.SIGLA FROM ${PUBLICO()}.unid_prod u WHERE u.PRODUTO = p.CODIGO AND u.FATOR_QTDE = 1 ORDER BY u.PADR_SAI = 'S' DESC, u.ITEM LIMIT 1),
					(SELECT u.SIGLA FROM ${PUBLICO()}.unid_prod u WHERE u.PRODUTO = p.CODIGO ORDER BY u.ITEM LIMIT 1)) unidade,
				(SELECT CONCAT(TRIM(u.SIGLA), '|', u.FATOR_QTDE) FROM ${PUBLICO()}.unid_prod u WHERE u.PRODUTO = p.CODIGO AND u.PADR_ENT = 'S' ORDER BY u.ITEM LIMIT 1) unidade_entrada,
				(SELECT CONCAT(TRIM(u.SIGLA), '|', u.FATOR_QTDE) FROM ${PUBLICO()}.unid_prod u WHERE u.PRODUTO = p.CODIGO AND u.PADR_SAI = 'S' ORDER BY u.ITEM LIMIT 1) unidade_saida
			FROM ${PUBLICO()}.cad_prod p
			LEFT JOIN ${PUBLICO()}.cad_pgru g ON g.CODIGO = p.GRUPO
			WHERE p.CODIGO IN (:codigos)`, { codigos: parte });
		for (const l of linhas) mapa.set(l.codigo, l);
	}
	return mapa;
}

/**
 * Unidade em que as quantidades do produto são exibidas (filtro unidade): base = fator 1; entrada/saída = a padrão do
 * cadastro (sem ela, a base). As quantidades em unidade base são divididas pelo fator; o custo por unidade, multiplicado.
 */
function unidadeExibida(c, escolha) {
	const base = { sigla: String((c && c.unidade) || '').trim(), fator: 1 };
	const texto = c && (escolha === 'entrada' ? c.unidade_entrada : escolha === 'saida' ? c.unidade_saida : null);
	if (!texto) return base;
	const [sigla, f] = String(texto).split('|');
	return { sigla: sigla || base.sigla, fator: num(f) > 0 ? num(f) : 1 };
}

/** Monta a lista de produtos da posição já com cadastro, movimentos e saldos, aplicando situação e texto. */
async function montarPosicao(f, formula, verCustos) {
	const [posicao, movimentos] = await Promise.all([calcularPosicao(f, formula), movimentosPorProduto(f)]);
	for (const codigo of movimentos.keys()) if (!posicao.has(codigo)) posicao.set(codigo, { produto: codigo, componentes: {}, estoque_atual: 0, estoque_real: 0 });

	const cadastro = await cadastroProdutos([...posicao.keys()]);
	const texto = f.texto.toLowerCase();
	const exato = codigoExato(f.texto);
	const lista = [];
	for (const p of posicao.values()) {
		const c = cadastro.get(p.produto) || { descricao: `Produto ${p.produto}` };
		const m = movimentos.get(p.produto) || {};
		const saldoFinal = arred(p.estoque_atual - num(m.liquido_depois));
		const un = unidadeExibida(c, f.unidade);
		const conv = (v) => arred(num(v) / un.fator);
		const item = {
			produto: p.produto,
			descricao: String(c.descricao || '').trim(),
			referencia: String(c.referencia || '').trim(),   // Identificação 1 (NUM_ORIGINAL)
			outro_cod: String(c.outro_cod || '').trim(),     // Identificação 2 (OUTRO_COD)
			codigo_barras: String(c.codigo_barras || '').trim(),
			grupo_nome: c.grupo_nome || '',
			unidade: un.sigla || c.unidade || '',
			unidade_base: c.unidade || '',
			fator_unidade: un.fator,
			ativo: c.ativo || 'S',
			// Mínimo do cadastro, tratado como unidade base (mesma unidade do estoque atual desta tela)
			estoque_min: conv(c.estoque_min),
			estoque_max: conv(c.estoque_max),
			estoque_atual: conv(p.estoque_atual),
			estoque_real: conv(p.estoque_real),
			componentes: Object.fromEntries(Object.entries(p.componentes).map(([k, v]) => [k, conv(v)])),
			entradas: conv(m.entradas),
			saidas: conv(m.saidas),
			movimentos: num(m.movimentos),
			ultimo_movimento: null, // preenchida em produtos() (ultimosMovimentos)
			saldo_inicial: conv(saldoFinal - num(m.liquido_periodo)),
			saldo_final: conv(saldoFinal),
			no_setor: !!p.no_setor,
		};
		if (verCustos) {
			// Custo do cadastro e do movimento por unidade base; na unidade exibida, × fator. O valor do estoque não muda
			item.custo_medio = Math.round(num(c.custo_medio) * un.fator * 1e6) / 1e6;
			item.valor_estoque = Math.round(Math.max(p.estoque_atual, 0) * num(c.custo_medio) * 100) / 100;
			// Custo de venda: média do custo das vendas do período ponderada pela quantidade (null sem venda)
			const qtdVendida = num(m.venda_quantidade);
			item.custo_venda = qtdVendida > 0 ? Math.round(num(m.venda_custo) / qtdVendida * un.fator * 10000) / 10000 : null;
		}

		const temSaldo = item.estoque_atual !== 0 || item.estoque_real !== 0 || item.movimentos > 0
			|| Object.values(item.componentes).some((v) => v !== 0);
		const ok = {
			'': temSaldo,
			todos: true,
			positivo: item.estoque_atual > 0,
			negativo: item.estoque_atual < 0,
			zerado: item.estoque_atual === 0 && item.no_setor,
			real_negativo: item.estoque_real < 0,
			abaixo_minimo: item.estoque_min > 0 && item.estoque_atual < item.estoque_min,
			movimentados: item.movimentos > 0,
		}[f.situacao];
		if (!ok) continue;
		if (f.ativo && (item.ativo === 'N' ? 'N' : 'S') !== f.ativo) continue;
		if (exato !== null) {
			if (item.produto !== exato) continue;
		} else if (texto && !(String(item.produto) === texto || item.descricao.toLowerCase().includes(texto)
			|| item.referencia.toLowerCase().includes(texto) || item.outro_cod.toLowerCase().includes(texto)
			|| item.codigo_barras.toLowerCase().includes(texto))) continue;
		lista.push(item);
	}
	return lista;
}

/** Junção e expressão da quantidade de mvto_produtos (alias m) na unidade exibida (base, entrada ou saída). */
function quantidadeExibidaSql(escolha) {
	if (escolha !== 'entrada' && escolha !== 'saida') return { join: '', q: unidadesEstoque.sql.base('m') };
	const coluna = escolha === 'entrada' ? 'PADR_ENT' : 'PADR_SAI';
	return {
		join: `LEFT JOIN (SELECT PRODUTO, MIN(NULLIF(FATOR_QTDE, 0)) fator FROM ${PUBLICO()}.unid_prod WHERE ${coluna} = 'S' GROUP BY PRODUTO) ux ON ux.PRODUTO = m.PRODUTO`,
		q: `(${unidadesEstoque.sql.base('m')} / IFNULL(ux.fator, 1))`,
	};
}

/**
 * Gráficos opcionais do painel (Personalizar painel), calculados só quando o usuário os escolheu (graficos=a,b):
 *  - valor_setor: estoque atual de cada setor (quantidade na unidade exibida) e o valor (saldo positivo de cada linha
 *    do setor × custo médio do cadastro; só com a 009.11);
 *  - saidas_grupo: saídas do período por grupo de produto (quantidade na unidade exibida; valor = quantidade × custo
 *    médio gravado no movimento, só com a 009.11). Os 10 maiores.
 */
async function graficosExtras(f, graficos, verCustos) {
	const extras = {};
	if (!f.setores.length) return extras;
	if (graficos.has('valor_setor')) {
		const ux = f.unidade === 'entrada' || f.unidade === 'saida'
			? `LEFT JOIN (SELECT PRODUTO, MIN(NULLIF(FATOR_QTDE, 0)) fator FROM ${PUBLICO()}.unid_prod WHERE ${f.unidade === 'entrada' ? 'PADR_ENT' : 'PADR_SAI'} = 'S' GROUP BY PRODUTO) ux ON ux.PRODUTO = ps.PRODUTO`
			: '';
		const saldo = unidadesEstoque.sql.saldoBase('ps', 'ups');
		const linhas = await consultar(`
			SELECT ps.SETOR setor, TRIM(s.NOME) nome, SUM(${saldo}${ux ? ' / IFNULL(ux.fator, 1)' : ''}) quantidade,
				SUM(GREATEST(${saldo}, 0) * COALESCE(p.CUSTO_MEDIO, 0)) valor
			FROM ${PRINCIPAL()}.prod_setor ps
			LEFT JOIN ${PUBLICO()}.unid_prod ups ON ups.CODIGO = ps.ID_UNID_PROD
			LEFT JOIN ${PUBLICO()}.cad_prod p ON p.CODIGO = ps.PRODUTO
			LEFT JOIN ${PRINCIPAL()}.setores s ON s.CODIGO = ps.SETOR
			${ux}
			WHERE ps.LIG_COD_REFERENCIA = 0 AND ps.SETOR IN (:setores)${filtroProduto(f)('ps.PRODUTO')}
			GROUP BY ps.SETOR, s.NOME`, f);
		extras.por_setor = linhas
			.map((l) => ({ setor: l.setor, nome: l.nome || `Setor ${l.setor}`, quantidade: arred(l.quantidade), valor: verCustos ? Math.round(num(l.valor) * 100) / 100 : null }))
			.sort((a, b) => (verCustos ? b.valor - a.valor : b.quantidade - a.quantidade));
	}
	if (graficos.has('saidas_grupo')) {
		const { join, q } = quantidadeExibidaSql(f.unidade);
		const linhas = await consultar(`
			SELECT p.GRUPO grupo, TRIM(g.NOME) nome, SUM(${q}) saidas, SUM(m.QUANTIDADE * COALESCE(m.CUSTO_MEDIO, 0)) valor, COUNT(*) movimentos
			FROM ${PRINCIPAL()}.mvto_produtos m ${join}
			LEFT JOIN ${PUBLICO()}.cad_prod p ON p.CODIGO = m.PRODUTO
			LEFT JOIN ${PUBLICO()}.cad_pgru g ON g.CODIGO = p.GRUPO
			WHERE ${movimentosWhere(f)} AND m.ENT_SAI = 'S'
			GROUP BY p.GRUPO, g.NOME`, f);
		const lista = linhas
			.map((l) => ({ grupo: num(l.grupo), nome: l.nome || 'Sem grupo', saidas: arred(l.saidas), valor: verCustos ? Math.round(num(l.valor) * 100) / 100 : null, movimentos: num(l.movimentos) }))
			.sort((a, b) => (verCustos ? b.valor - a.valor : b.saidas - a.saidas));
		extras.saidas_por_grupo = lista.slice(0, 10);
		extras.saidas_grupos_total = lista.length;
	}
	return extras;
}

/** Linhas de prod_setor com saldo e FATOR_QTDE = 0 nos setores filtrados (explicadas na tela). */
async function linhasFatorZerado(f) {
	if (!f.setores.length) return { linhas: 0, produtos: 0 };
	const [r] = await consultar(`SELECT COUNT(*) linhas, COUNT(DISTINCT ps.PRODUTO) produtos FROM ${PRINCIPAL()}.prod_setor ps
		WHERE ps.LIG_COD_REFERENCIA = 0 AND ps.FATOR_QTDE = 0 AND ps.ESTOQUE <> 0 AND ps.SETOR IN (:setores)${filtroProduto(f)('ps.PRODUTO')}`, f);
	return { linhas: num(r && r.linhas), produtos: num(r && r.produtos) };
}

/** GET /movimentacao_estoque/resumo: indicadores do painel. */
module.exports.resumo = async function (req, res) {
	try {
		if (await semPermissao(req, res)) return;
		const f = await lerFiltros(req.query, req.userId);
		const formula = await lerFormula();
		const verCustos = await helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId);
		const lista = await montarPosicao({ ...f, situacao: 'todos', texto: '', ativo: '' }, formula, verCustos);

		const totais = { estoque_atual: 0, estoque_real: 0, valor_estoque: 0 };
		const contagem = { com_estoque: 0, positivos: 0, negativos: 0, zerados: 0, real_negativo: 0, abaixo_minimo: 0, movimentados: 0 };
		const componentes = Object.fromEntries(COMPONENTES.map((c) => [c.chave, 0]));
		for (const p of lista) {
			totais.estoque_atual += p.estoque_atual;
			totais.estoque_real += p.estoque_real;
			if (verCustos) totais.valor_estoque += p.valor_estoque;
			if (p.estoque_atual !== 0) contagem.com_estoque++;
			if (p.estoque_atual > 0) contagem.positivos++;
			if (p.estoque_atual < 0) contagem.negativos++;
			if (p.estoque_atual === 0 && p.no_setor) contagem.zerados++;
			if (p.estoque_real < 0) contagem.real_negativo++;
			if (p.estoque_min > 0 && p.estoque_atual < p.estoque_min) contagem.abaixo_minimo++;
			if (p.movimentos > 0) contagem.movimentados++;
			for (const [k, v] of Object.entries(p.componentes)) componentes[k] += v;
		}

		// Movimentações do período por tipo e ao longo do tempo: por dia até um mês; acima disso, por mês
		// (soma dos dias de cada mês), para o gráfico não ter centenas de barras
		const umMesDepois = new Date(`${f.data_inicial}T12:00:00`);
		umMesDepois.setMonth(umMesDepois.getMonth() + 1);
		const agrupamento = f.data_final > umMesDepois.toISOString().slice(0, 10) ? 'mes' : 'dia';
		const formatoData = agrupamento === 'mes' ? '%Y-%m-01' : '%Y-%m-%d';

		let porTipo = [];
		let porPeriodo = [];
		let maisMovimentados = [];
		if (f.setores.length) {
			const where = movimentosWhere(f);
			// mvto_produtos.QUANTIDADE já está na unidade base; na unidade exibida, ÷ fator dela
			const { join, q } = quantidadeExibidaSql(f.unidade);
			[porTipo, porPeriodo] = await Promise.all([
				consultar(`SELECT m.TIPO tipo, SUM(IF(m.ENT_SAI = 'E', ${q}, 0)) entradas, SUM(IF(m.ENT_SAI = 'S', ${q}, 0)) saidas, COUNT(*) movimentos
					FROM ${PRINCIPAL()}.mvto_produtos m ${join} WHERE ${where} GROUP BY m.TIPO ORDER BY movimentos DESC`, f),
				consultar(`SELECT DATE_FORMAT(m.DATA_MVTO, '${formatoData}') data, SUM(IF(m.ENT_SAI = 'E', ${q}, 0)) entradas, SUM(IF(m.ENT_SAI = 'S', ${q}, 0)) saidas, COUNT(*) movimentos
					FROM ${PRINCIPAL()}.mvto_produtos m ${join} WHERE ${where} GROUP BY 1 ORDER BY 1`, f),
			]);
			maisMovimentados = lista.filter((p) => p.movimentos > 0)
				.sort((a, b) => (b.entradas + b.saidas) - (a.entradas + a.saidas)).slice(0, 5)
				.map((p) => ({ produto: p.produto, descricao: p.descricao, unidade: p.unidade, entradas: p.entradas, saidas: p.saidas, movimentos: p.movimentos }));
		}
		const graficos = new Set(String(req.query.graficos || '').split(',').map((g) => g.trim()));
		const [fatorZerado, extras, casas] = await Promise.all([linhasFatorZerado(f), graficosExtras(f, graficos, verCustos), casasQuantidade(f)]);
		const periodo = porTipo.reduce((t, l) => ({
			entradas: t.entradas + num(l.entradas), saidas: t.saidas + num(l.saidas), movimentos: t.movimentos + num(l.movimentos),
		}), { entradas: 0, saidas: 0, movimentos: 0 });

		res.json({
			filtros: { data_inicial: f.data_inicial, data_final: f.data_final, setores: f.setores },
			formula: {
				...formula,
				componentes: formula.componentes.map((c) => ({ ...c, total: arred(componentes[c.chave]) })),
			},
			ver_custos: verCustos,
			casas_quantidade: casas,
			unidade: { escolha: f.unidade, nome: UNIDADES_EXIBICAO[f.unidade] },
			// Linhas de setor com fator zerado e saldo: entram com o fator da unidade do setor (a consulta do desktop as zera)
			fator_zerado: fatorZerado,
			posicao: {
				...contagem,
				produtos: lista.filter((p) => p.no_setor || p.estoque_atual !== 0).length,
				estoque_atual: arred(totais.estoque_atual),
				estoque_real: arred(totais.estoque_real),
				valor_estoque: verCustos ? Math.round(totais.valor_estoque * 100) / 100 : null,
				por_setor: extras.por_setor || null, // só com graficos=valor_setor
			},
			periodo: {
				entradas: arred(periodo.entradas),
				saidas: arred(periodo.saidas),
				saldo: arred(periodo.entradas - periodo.saidas),
				movimentos: periodo.movimentos,
				produtos: contagem.movimentados,
				por_tipo: porTipo.map((l) => ({ tipo: l.tipo, nome: TIPOS[l.tipo] || l.tipo, entradas: arred(l.entradas), saidas: arred(l.saidas), movimentos: num(l.movimentos) })),
				agrupamento, // 'dia' ou 'mes' (data = 1º dia do mês)
				por_periodo: porPeriodo.map((l) => ({ data: l.data, entradas: arred(l.entradas), saidas: arred(l.saidas), movimentos: num(l.movimentos) })),
				mais_movimentados: maisMovimentados,
				saidas_por_grupo: extras.saidas_por_grupo || null, // só com graficos=saidas_grupo
				saidas_grupos_total: extras.saidas_grupos_total || 0,
			},
		});
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: 'Não foi possível calcular o painel de estoque.', erro: erro.message || String(erro) });
	}
};

const ORDENACOES_PRODUTOS = {
	produto: (p) => p.produto, descricao: (p) => p.descricao.toLowerCase(), estoque_atual: (p) => p.estoque_atual,
	estoque_real: (p) => p.estoque_real, entradas: (p) => p.entradas, saidas: (p) => p.saidas, saldo_inicial: (p) => p.saldo_inicial,
	valor_estoque: (p) => p.valor_estoque || 0, ultimo_movimento: (p) => p.ultimo_movimento || '',
	estoque_min: (p) => p.estoque_min, saldo_final: (p) => p.saldo_final,
	custo_medio: (p) => p.custo_medio || 0, custo_venda: (p) => p.custo_venda || 0,
	estoque_max: (p) => p.estoque_max || 0, movimentos: (p) => p.movimentos, grupo_nome: (p) => String(p.grupo_nome || '').toLowerCase(),
	ativo: (p) => (p.ativo === 'N' ? 'N' : 'S'),
};

function ordemPedida(q, permitidas, padrao) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		if (pedida && permitidas[pedida.campo]) return { campo: pedida.campo, direcao: String(pedida.ordem).toLowerCase() === 'asc' ? 'asc' : 'desc' };
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return padrao;
}

/** Filtro avançado inválido (422, com a mensagem do catálogo) ou erro inesperado (500). */
function responderErro(res, erro, texto) {
	if (erro instanceof filtros.ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	console.log(erro);
	return res.status(500).json({ message: texto, erro: erro.message || String(erro) });
}

const somenteTotal = (q) => String(q.somente_total || '') === '1';
const partes = (lista, tamanho = 5000) => Array.from({ length: Math.ceil(lista.length / tamanho) }, (_, i) => lista.slice(i * tamanho, (i + 1) * tamanho));

/** Códigos de produto (dentre `codigos`) que atendem a expressão do cadastro (cad_prod "p") do filtro avançado. */
async function codigosDoCadastro(sql, repl, codigos) {
	const ok = new Set();
	for (const parte of partes(codigos)) {
		const linhas = await consultar(`SELECT p.CODIGO codigo FROM ${PUBLICO()}.cad_prod p WHERE p.CODIGO IN (:codigos) AND ${sql}`,
			{ ...repl, codigos: parte, setores: repl.setores && repl.setores.length ? repl.setores : [0] });
		for (const l of linhas) ok.add(num(l.codigo));
	}
	return ok;
}

/** Valores das colunas escolhidas que vêm do cadastro (catálogo com `sql`), gravados na linha como col_<chave>. */
async function colunasDoCadastro(itens, catalogo, chaves, setores) {
	if (!chaves.length || !itens.length) return;
	const porCodigo = new Map();
	for (const parte of partes([...new Set(itens.map((p) => p.produto))])) {
		const linhas = await consultar(`SELECT p.CODIGO codigo${colunasGrid.selectExtra(catalogo, chaves)} FROM ${PUBLICO()}.cad_prod p WHERE p.CODIGO IN (:codigos)`,
			{ codigos: parte, setores: setores.length ? setores : [0] });
		for (const l of linhas) porCodigo.set(num(l.codigo), l);
	}
	for (const p of itens) {
		const l = porCodigo.get(p.produto) || {};
		for (const c of chaves) p[`col_${c}`] = l[`col_${c}`] ?? null;
	}
}

const NUMERICAS = new Set(['quantidade', 'numero', 'custo', 'moeda']);

/**
 * GET /movimentacao_estoque/produtos: posição por produto (paginada; limit=-1 traz todos para a exportação).
 * avancado: filtro avançado (catálogo filtros.camposPosicao: cadastro no SQL, calculados depois do cálculo);
 * colunas: colunas escolhidas na grid (as do cadastro vêm como col_<chave>); somente_total=1: só a contagem.
 */
module.exports.produtos = async function (req, res) {
	try {
		if (await semPermissao(req, res)) return;
		const f = await lerFiltros(req.query, req.userId);
		// Exportar selecionados: só os produtos marcados (dentro dos demais filtros); nenhum código válido = nenhum produto
		if (f.codigos.length) {
			const marcados = f.produtos.length ? f.produtos.filter((c) => f.codigos.includes(c)) : f.codigos;
			f.produtos = marcados.length ? marcados : [-1];
		}
		const formula = await lerFormula();
		const verCustos = await helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId);
		let lista = await montarPosicao(f, formula, verCustos);

		// Colunas do cadastro escolhidas na grid (custos só com a 009.11)
		const catalogo = filtros.colunasPosicao();
		const extras = req.query.colunas
			? colunasGrid.colunasValidas(catalogo, req.query.colunas).filter((c) => catalogo[c].sql && (!catalogo[c].permissao || verCustos))
			: [];
		const ordenacoes = { ...ORDENACOES_PRODUTOS };
		for (const c of extras) {
			ordenacoes[c] = NUMERICAS.has(catalogo[c].tipo)
				? (p) => num(p[`col_${c}`])
				: (p) => String(p[`col_${c}`] ?? '').toLowerCase();
		}

		const { campo, direcao } = ordemPedida(req.query, ordenacoes, { campo: 'descricao', direcao: 'asc' });
		const limit = req.query.limit === undefined ? 25 : parseInt(req.query.limit, 10);
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const soTotal = somenteTotal(req.query);
		const usados = filtros.camposUsados(req.query.avancado);

		// Data do último movimento: para a lista toda só quando ordena, filtra por ela ou exporta; senão, só para a página
		const datasDe = async (itens) => {
			const ultimos = await ultimosMovimentos(f, itens.map((p) => p.produto));
			itens.forEach((p) => { p.ultimo_movimento = ultimos.get(p.produto) || null; });
		};
		const datasTodas = usados.has('ultimo_movimento') || (!soTotal && (campo === 'ultimo_movimento' || !(limit > 0)));
		if (datasTodas) await datasDe(lista);

		// Filtro avançado: depois do cálculo, para o total, a paginação e a exportação baterem
		if (req.query.avancado) {
			lista = await filtros.filtrarPosicao(lista, req.query.avancado, {
				permitir: await filtros.permitido(req), setores: f.setores, buscarCodigos: codigosDoCadastro,
			});
		}
		if (soTotal) return res.json({ total: lista.length });

		const colunasTodas = extras.includes(campo) || !(limit > 0);
		if (colunasTodas) await colunasDoCadastro(lista, catalogo, extras, f.setores);

		const chave = ordenacoes[campo];
		const fator = direcao === 'asc' ? 1 : -1;
		lista.sort((a, b) => {
			const x = chave(a);
			const y = chave(b);
			return (x < y ? -1 : x > y ? 1 : a.produto - b.produto) * fator;
		});

		const pagina = limit > 0 ? lista.slice(offset, offset + limit) : lista;
		if (!datasTodas) await datasDe(pagina);
		if (!colunasTodas) await colunasDoCadastro(pagina, catalogo, extras, f.setores);
		res.json({
			total: lista.length,
			formula: formula.componentes.filter((c) => c.ativo).map(({ chave, nome, sinal }) => ({ chave, nome, sinal })),
			ver_custos: verCustos,
			casas_quantidade: await casasQuantidade(f),
			data: pagina,
		});
	} catch (erro) {
		responderErro(res, erro, 'Não foi possível carregar a posição do estoque.');
	}
};

// ENT_SAI: E = entrada, S = saída, X = registro que não movimentou estoque (só aparece quando filtrado
// por ele e nunca entra em entradas, saídas, saldos nem na data do último movimento)
function movimentosWhere(f) {
	const where = [
		'm.DATA_MVTO BETWEEN :data_inicial AND :data_final', "m.CANCELADA = 'N'", 'm.SETOR IN (:setores)',
		f.ent_sai ? 'm.ENT_SAI = :ent_sai' : "m.ENT_SAI IN ('E', 'S')",
	];
	if (f.produto) where.push('m.PRODUTO = :produto');
	if (f.produtos && f.produtos.length) where.push('m.PRODUTO IN (:produtos)');
	if (f.tipo) where.push('m.TIPO = :tipo');
	return where.join(' AND ');
}

const ORDENACOES_MOVIMENTOS = {
	data: 'm.DATA_MVTO {d}, m.HORA_MVTO {d}, m.CODIGO {d}',
	produto: 'p.DESCRICAO {d}, m.DATA_MVTO DESC, m.CODIGO DESC',
	quantidade: 'm.QUANTIDADE {d}, m.CODIGO DESC', // unidade base
	tipo: 'm.TIPO {d}, m.DATA_MVTO DESC, m.CODIGO DESC',
	setor: 's.NOME {d}, m.DATA_MVTO DESC, m.CODIGO DESC',
};

/** GET /movimentacao_estoque/movimentos: movimentações do período (paginadas; limit=-1 traz todas). */
module.exports.movimentos = async function (req, res) {
	try {
		if (await semPermissao(req, res)) return;
		const f = await lerFiltros(req.query, req.userId);
		const verCustos = await helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId);
		if (!f.setores.length) return res.json({ total: 0, data: [] });

		// Colunas escolhidas na grid que não vêm na consulta base (catálogo com `sql`; custos só com a 009.11)
		const catalogo = filtros.colunasMovimentos();
		const extras = req.query.colunas
			? colunasGrid.colunasValidas(catalogo, req.query.colunas).filter((c) => catalogo[c].sql && (!catalogo[c].permissao || verCustos))
			: [];

		const joins = `
			FROM ${PRINCIPAL()}.mvto_produtos m
			LEFT JOIN ${PUBLICO()}.cad_prod p ON p.CODIGO = m.PRODUTO
			LEFT JOIN ${PRINCIPAL()}.setores s ON s.CODIGO = m.SETOR`;
		let where = movimentosWhere(f);
		const repl = { ...f };
		// Exportar selecionados: só as movimentações marcadas (código da linha em mvto_produtos)
		if (f.codigos.length) where += ' AND m.CODIGO IN (:codigos)';
		const exato = codigoExato(f.texto);
		if (exato !== null) {
			where += ' AND m.PRODUTO = :produto_exato';
			repl.produto_exato = exato;
		} else if (f.texto) {
			where += ' AND (p.DESCRICAO LIKE :texto_like OR p.NUM_ORIGINAL LIKE :texto_like OR p.OUTRO_COD LIKE :texto_like OR p.NUM_FABRICANTE LIKE :texto_like OR m.PRODUTO = :texto_num OR m.CHAVE_MVTO = :texto_num)';
			repl.texto_like = `%${f.texto}%`;
			repl.texto_num = inteiro(f.texto) ?? -1;
		}
		// Lote/série: movimentos com esse lote em mvto_lotes_series (mesma ponta: setor e entrada/saída do movimento)
		if (f.lote || f.lote_serie) {
			where += ` AND EXISTS (SELECT 1 FROM ${PRINCIPAL()}.mvto_lotes_series mls JOIN ${PUBLICO()}.lotes_series ls ON ls.CODIGO = mls.LOTE_SERIE
				WHERE ${LIGACAO_LOTES} AND ${f.lote_serie ? 'ls.CODIGO = :lote_serie' : '(ls.LOTE LIKE :lote_like OR ls.SERIE LIKE :lote_like)'})`;
			repl.lote_like = `%${f.lote}%`;
		}
		// Filtro avançado: movimento e produto, tudo no SQL pelo catálogo (filtros.camposMovimentos)
		if (req.query.avancado) {
			const avancado = compilar(req.query.avancado, filtros.camposMovimentos(), { permitido: await filtros.permitido(req) });
			if (avancado.sql) {
				where += ` AND ${avancado.sql}`;
				Object.assign(repl, avancado.repl);
			}
		}

		const ordenacoes = { ...ORDENACOES_MOVIMENTOS };
		for (const c of extras) ordenacoes[c] = `\`col_${c}\` {d}, m.CODIGO DESC`;
		const { campo, direcao } = ordemPedida(req.query, ordenacoes, { campo: 'data', direcao: 'desc' });
		const order = ordenacoes[campo].replace(/\{d\}/g, direcao.toUpperCase());
		const limit = req.query.limit === undefined ? 25 : parseInt(req.query.limit, 10);
		let limite = '';
		if (limit > 0) {
			limite = ' LIMIT :limit OFFSET :offset';
			repl.limit = limit;
			repl.offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		}

		const [{ total }] = await consultar(`SELECT COUNT(*) total ${joins} WHERE ${where}`, repl);
		if (somenteTotal(req.query)) return res.json({ total: num(total) });
		const linhas = await consultar(`
			SELECT m.CODIGO codigo, m.CHAVE_MVTO chave, m.ITEM item, m.TIPO tipo, m.ENT_SAI ent_sai, DATE_FORMAT(m.DATA_MVTO, '%Y-%m-%d') data, TIME_FORMAT(m.HORA_MVTO, '%H:%i') hora,
				m.PRODUTO produto, p.DESCRICAO descricao, p.NUM_ORIGINAL referencia, p.OUTRO_COD outro_cod, p.NUM_FABRICANTE codigo_barras, m.UNIDADE unidade_mov, m.FATOR_QTDE fator_qtde,
				${unidadesEstoque.sql.documento('m')} quantidade_mov, m.QUANTIDADE quantidade, m.CFOP cfop, m.TOTAL total, m.CUSTO_MEDIO custo_medio,
				m.SETOR setor, s.NOME setor_nome, s.FILIAL filial${colunasGrid.selectExtra(catalogo, extras)}
			${joins} WHERE ${where} ORDER BY ${order}${limite}`, repl);

		await documentos(linhas);
		const lotes = await lotesDosMovimentos(linhas.map((l) => l.codigo));
		const cadastro = await cadastroProdutos([...new Set(linhas.map((l) => l.produto))]);
		res.json({
			total: num(total),
			ver_custos: verCustos,
			casas_quantidade: await casasQuantidade(f),
			unidade: { escolha: f.unidade, nome: UNIDADES_EXIBICAO[f.unidade] },
			data: linhas.map((l) => {
				const c = cadastro.get(l.produto);
				const un = c ? unidadeExibida(c, f.unidade) : { sigla: String(l.unidade_mov || '').trim(), fator: num(l.fator_qtde) || 1 };
				const item = {
					codigo: l.codigo, chave: l.chave, tipo: l.tipo, tipo_nome: TIPOS[l.tipo] || l.tipo, ent_sai: l.ent_sai, data: l.data, hora: l.hora,
					produto: l.produto, descricao: String(l.descricao || `Produto ${l.produto}`).trim(), referencia: String(l.referencia || '').trim(),
					outro_cod: String(l.outro_cod || '').trim(), codigo_barras: String(l.codigo_barras || '').trim(),
					// quantidade: na unidade exibida (base por padrão); quantidade_mov: na unidade do documento; quantidade_base: fator 1
					unidade: un.sigla || String(l.unidade_mov || '').trim(), fator_unidade: un.fator, unidade_base: (c && c.unidade) || '',
					unidade_mov: String(l.unidade_mov || '').trim(), fator_qtde: num(l.fator_qtde),
					quantidade_mov: arred(l.quantidade_mov), quantidade: arred(num(l.quantidade) / un.fator), quantidade_base: arred(l.quantidade),
					setor: l.setor, setor_nome: l.setor_nome || (l.setor ? `Setor ${l.setor}` : 'Sem setor'), filial: l.filial,
					documento: l.documento, participante: l.participante || '', cfop: String(l.cfop || '').trim(),
					// Lotes/séries do movimento (mvto_lotes_series), na unidade do documento
					lotes: lotes.get(l.codigo) || [],
				};
				for (const c of extras) item[`col_${c}`] = l[`col_${c}`] ?? null;
				if (verCustos) {
					item.total = Math.round(num(l.total) * 100) / 100;
					item.custo_medio = num(l.custo_medio); // por unidade base, como o desktop grava
				}
				return item;
			}),
		});
	} catch (erro) {
		responderErro(res, erro, 'Não foi possível carregar as movimentações.');
	}
};

/*
 * Ligação de mvto_lotes_series com o movimento (m): mesma CHAVE_MVTO/ITEM/TIPO e mesma ponta (a transferência T tem
 * as duas pontas com a mesma chave). Linhas antigas sem SETOR/ENT_SAI valem para o movimento da chave, como no estorno
 * (services/estoque/movimento.js) e no rastreio do lote.
 */
const LIGACAO_LOTES = `mls.CHAVE_MVTO = m.CHAVE_MVTO AND mls.ITEM = m.ITEM AND mls.TIPO = m.TIPO
	AND (mls.SETOR IS NULL OR mls.SETOR = 0 OR mls.SETOR = m.SETOR) AND (mls.ENT_SAI IS NULL OR mls.ENT_SAI = '' OR mls.ENT_SAI = m.ENT_SAI)`;

/** Lotes/séries de cada movimento (código do mvto_produtos → [{ lote_serie, lote, serie, validade, quantidade }]). */
async function lotesDosMovimentos(codigos) {
	const mapa = new Map();
	if (!codigos.length) return mapa;
	const linhas = await consultar(`SELECT m.CODIGO mvto, ls.CODIGO lote_serie, TRIM(ls.LOTE) lote, TRIM(ls.SERIE) serie,
			IF(ls.DATA_VALID > '1900-01-01', DATE_FORMAT(ls.DATA_VALID, '%Y-%m-%d'), NULL) validade, SUM(ABS(mls.QUANTIDADE)) quantidade
		FROM ${PRINCIPAL()}.mvto_produtos m
		JOIN ${PRINCIPAL()}.mvto_lotes_series mls ON ${LIGACAO_LOTES}
		LEFT JOIN ${PUBLICO()}.lotes_series ls ON ls.CODIGO = mls.LOTE_SERIE
		WHERE m.CODIGO IN (:codigos)
		GROUP BY m.CODIGO, mls.LOTE_SERIE
		ORDER BY m.CODIGO, ls.DATA_VALID, ls.CODIGO`, { codigos });
	for (const l of linhas) {
		if (!mapa.has(l.mvto)) mapa.set(l.mvto, []);
		mapa.get(l.mvto).push({ lote_serie: num(l.lote_serie), lote: l.lote || '', serie: l.serie || '', validade: l.validade || null, quantidade: arred(l.quantidade) });
	}
	return mapa;
}

/** Documento de origem de cada movimento: nota fiscal (com cliente/fornecedor) ou movimento interno. */
async function documentos(linhas) {
	const notas = [...new Set(linhas.filter((l) => l.tipo === 'F').map((l) => l.chave))];
	const internos = [...new Set(linhas.filter((l) => ['T', 'Q'].includes(l.tipo)).map((l) => l.chave))];
	// Acerto de estoque (TIPO A, CHAVE 0): o nº é o ITEM e o histórico fica em ace_hist (Compras > Estoque > Acertos de estoque)
	const acertos = [...new Set(linhas.filter((l) => l.tipo === 'A' && !num(l.chave)).map((l) => l.item))];
	const historicos = new Map();
	if (acertos.length) {
		const r = await consultar(`SELECT ITEM item, TRIM(HISTORICO) historico FROM ${PRINCIPAL()}.ace_hist WHERE TIPO = 'A' AND ITEM IN (:acertos)`, { acertos });
		for (const a of r) historicos.set(num(a.item), a.historico || '');
	}

	const nf = new Map();
	if (notas.length) {
		const r = await consultar(`
			SELECT n.CODIGO codigo, n.NUMERO_NF numero, n.FILIAL filial, sr.NOME serie,
				CASE WHEN n.CLI_FOR = 'F'
					THEN (SELECT IF(fo.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(fo.NOME_FANTASIA), fo.RAZAO_SOCIAL) FROM ${PUBLICO()}.cad_forn fo WHERE fo.CODIGO = n.CODIGO_CLI_FOR)
					ELSE (SELECT IF(c.APELIDO REGEXP '[0-9A-Za-z]', TRIM(c.APELIDO), c.NOME) FROM ${PUBLICO()}.cad_clie c WHERE c.CODIGO = n.CODIGO_CLI_FOR) END participante,
				n.CLI_FOR cli_for
			FROM ${PRINCIPAL()}.cad_nf n
			LEFT JOIN ${PRINCIPAL()}.series sr ON sr.CODIGO = n.SERIE
			WHERE n.CODIGO IN (:notas)`, { notas }).catch(() => consultar(`
			SELECT n.CODIGO codigo, n.NUMERO_NF numero, n.FILIAL filial, n.SERIE serie, NULL participante, n.CLI_FOR cli_for
			FROM ${PRINCIPAL()}.cad_nf n WHERE n.CODIGO IN (:notas)`, { notas }));
		for (const n of r) nf.set(n.codigo, n);
	}

	const mi = new Map();
	if (internos.length) {
		const r = await consultar(`
			SELECT M.CODIGO codigo, M.ORIGEM origem, M.DESTINO destino, so.NOME origem_nome, sd.NOME destino_nome
			FROM ${PRINCIPAL()}.movinterno M
			LEFT JOIN ${PRINCIPAL()}.setores so ON so.CODIGO = M.ORIGEM
			LEFT JOIN ${PRINCIPAL()}.setores sd ON sd.CODIGO = M.DESTINO
			WHERE M.CODIGO IN (:internos)`, { internos });
		for (const m of r) mi.set(m.codigo, m);
	}

	for (const l of linhas) {
		const n = l.tipo === 'F' ? nf.get(l.chave) : null;
		const m = ['T', 'Q'].includes(l.tipo) ? mi.get(l.chave) : null;
		if (n) {
			l.documento = { tipo: 'nota', codigo: n.codigo, texto: `NF ${n.numero}${n.serie ? ` série ${n.serie}` : ''}` };
			l.participante = n.participante ? `${n.cli_for === 'F' ? 'Fornecedor' : 'Cliente'}: ${String(n.participante).trim()}` : '';
		} else if (m) {
			l.documento = { tipo: 'interno', codigo: m.codigo, texto: `${l.tipo === 'T' ? 'Transferência' : 'Requisição'} nº ${m.codigo}` };
			l.participante = l.tipo === 'T' ? `${m.origem_nome || 'Setor ' + m.origem} → ${m.destino_nome || 'Setor ' + m.destino}` : (m.origem_nome || '');
		} else if (l.tipo === 'A' && !num(l.chave)) {
			l.documento = { tipo: 'acerto', codigo: l.item, texto: `Acerto nº ${l.item}` };
			l.participante = historicos.get(num(l.item)) || '';
		} else {
			l.documento = { tipo: 'outro', codigo: l.chave, texto: l.chave ? `Nº ${l.chave}` : '' };
		}
	}
}

/** GET /movimentacao_estoque/opcoes: tipos de movimento e fórmula do estoque real (para os filtros e a legenda). */
module.exports.opcoes = async function (req, res) {
	try {
		if (await semPermissao(req, res)) return;
		const formula = await lerFormula();
		res.json({ tipos: Object.entries(TIPOS).map(([codigo, nome]) => ({ codigo, nome })), formula, unidades: UNIDADES_EXIBICAO });
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: 'Não foi possível carregar as opções.', erro: erro.message || String(erro) });
	}
};

module.exports.TIPOS = TIPOS;
// Regras compartilhadas com a Evolução do estoque (CRM e BI): permissão, setores do usuário e consulta
module.exports.comum = { semPermissao, lerFiltros, setoresDoUsuario, consultar, PERMISSAO_CUSTOS, CAMINHO_PERMISSAO, PRINCIPAL, PUBLICO, num, hoje, dataValida, inteiro };
// Estoque atual e real (fórmula de Parâmetros) usados também pela prévia de Compras > Solicitações de compra
module.exports.estoqueReal = { lerFormula, calcularPosicao };
module.exports.documentos = documentos;
// Lotes/séries de cada movimento (também na Movimentação de produtos)
module.exports.lotesDosMovimentos = lotesDosMovimentos;
// Cadastro e unidade exibida dos produtos (também no Relatório extrato de produtos)
module.exports.cadastro = { cadastroProdutos, unidadeExibida };
