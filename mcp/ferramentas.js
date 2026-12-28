const { z } = require('zod');
const { escolher } = require('./limpeza');
const { restricaoDoAviso } = require('./permissoes');

/*
 * Ferramentas de consulta do assistente de IA. Cada uma chama endpoints da API (mcp/rotas.js) e devolve só os campos
 * escolhidos aqui, com o total. A descrição é o que o assistente lê para decidir quando usar a ferramenta: diga o que
 * ela responde, as unidades e o que os filtros significam.
 *
 *   { nome, titulo, descricao, entrada (campos zod), executar(consultar, argumentos) }
 *   consultar(caminho, parametros) devolve o JSON da API como o usuário da conexão, com `restricoes` quando algo ficou de fora
 *   (services/parametro/assistente_acesso.js). A ferramenta sempre repassa esse campo.
 */
const LIMITE_PADRAO = 20;
const LIMITE_MAXIMO = 50;
const TITULOS_MES = 24;

const data = (texto) => z.iso.date().optional().describe(`${texto} (AAAA-MM-DD)`);
const busca = (texto) => z.string().trim().max(100).optional().describe(texto);
const empresa = z.number().int().positive().optional().describe('Código da empresa (filial). Sem ele, todas as liberadas ao usuário.');
const PAGINA = {
	limite: z.number().int().min(1).max(LIMITE_MAXIMO).default(LIMITE_PADRAO).describe(`Registros por página (até ${LIMITE_MAXIMO}).`),
	pagina: z.number().int().min(1).max(10000).default(1).describe('Página, a partir de 1.'),
};
const paginar = ({ limite, pagina }) => ({ limit: limite, offset: (pagina - 1) * limite });
const ordem = (campo, sentido = 'asc') => [{ campo, ordem: sentido }];

const comRestricoes = (r) => (r && r.restricoes && r.restricoes.length ? { restricoes: r.restricoes } : {});
const nadaAparece = (r) => !!(r && r.restricoes && r.restricoes.some((x) => x.nada_aparece));

/**
 * { restricoes, total, pagina, ha_mais, ...extras, registros } a partir da resposta { total, data } da API. Se o usuário não
 * pode ver nenhum registro, sai sem total nem somas: "R$ 0,00" pareceria uma resposta.
 */
function lista(resposta, { limite, pagina }, formatar, extras = {}) {
	const linhas = resposta.data || [];
	const total = Number(resposta.total) || 0;
	if (!total && nadaAparece(resposta)) return { ...comRestricoes(resposta), registros: [] };
	return { ...comRestricoes(resposta), total, pagina, ha_mais: pagina * limite < total, ...extras, registros: linhas.map(formatar) };
}

const nomeEmpresa = (f) => (f && typeof f === 'object' ? f.nome_fantasia || f.nome_reduz || f.razao_social : f);

const LISTAS = [
	{
		nome: 'buscar_clientes', titulo: 'Clientes',
		descricao: 'Procura clientes por nome, nome fantasia, CPF/CNPJ, cidade ou código. Use para descobrir o código do cliente antes de consultar o detalhe ou os títulos dele. Se a pessoa falar dos clientes dela ("meus clientes", "minha carteira", "que clientes eu tenho"), use somente_meus.',
		entrada: { texto: busca('Nome, documento, cidade ou código.'), estado: z.string().regex(/^[A-Z]{2}$/).optional().describe('UF.'), somente_meus: z.boolean().default(false).describe('Só os clientes em que o usuário é o vendedor.'), incluir_inativos: z.boolean().default(false), ...PAGINA },
		async executar(consultar, a) {
			const r = await consultar('/cliente', { meus: a.somente_meus ? '1' : '', texto: a.texto, estado: a.estado, ativo: a.incluir_inativos ? '' : 'S', ordem: ordem('nome'), ...paginar(a) });
			return lista(r, a, (c) => escolher(c, ['codigo', 'nome', 'apelido', 'doc', 'cidade', 'estado', 'telefone', 'celular', 'email', 'vendedor_nome', 'rede_grupo_nome', 'ativo', 'bloqueado']));
		},
	},
	{
		nome: 'buscar_fornecedores', titulo: 'Fornecedores',
		descricao: 'Procura fornecedores e transportadoras por razão social, nome fantasia, CNPJ/CPF, cidade ou código.',
		entrada: { texto: busca('Nome, documento, cidade ou código.'), estado: z.string().regex(/^[A-Z]{2}$/).optional().describe('UF.'), incluir_inativos: z.boolean().default(false), ...PAGINA },
		async executar(consultar, a) {
			const r = await consultar('/fornecedor', { texto: a.texto, estado: a.estado, ativo: a.incluir_inativos ? '' : 'S', ordem: ordem('razao_social'), ...paginar(a) });
			return lista(r, a, (f) => escolher(f, ['codigo', 'razao_social', 'nome_fantasia', 'cnpj', 'cidade', 'estado', 'telefone', 'celular', 'email', 'ativo']));
		},
	},
	{
		nome: 'buscar_produtos', titulo: 'Produtos',
		descricao: 'Procura produtos por descrição, código, referência ou marca, com o preço da tabela padrão e o estoque na unidade de saída.',
		entrada: { texto: busca('Palavras da descrição, código, referência ou marca.'), incluir_inativos: z.boolean().default(false), ...PAGINA },
		async executar(consultar, a) {
			const r = await consultar('/produto/cadastro', { texto: a.texto, ativo: a.incluir_inativos ? '' : 'S', ...paginar(a) });
			return lista(r, a, (p) => ({
				...escolher(p, ['codigo', 'descricao', 'num_original', 'num_fabricante', 'marca_nome', 'grupo_nome', 'categoria_nome', 'unidade', 'ativo']),
				preco: Number(p.preco) || 0, estoque: Number(p.estoque) || 0,
			}));
		},
	},
	{
		nome: 'contas_a_receber', titulo: 'Contas a receber',
		descricao: 'Títulos a receber, com a soma do valor de todos os filtrados (soma_valor, em reais), não só da página. Para os vencidos, use situacao "pendentes" e data_final de ontem.',
		entrada: {
			situacao: z.enum(['pendentes', 'recebidos', 'todos', 'caucao', 'cartorio', 'perdidos']).default('pendentes'),
			tipo_data: z.enum(['vencimento', 'lancamento', 'recebimento']).default('vencimento').describe('Data usada no período.'),
			data_inicial: data('Início do período'), data_final: data('Fim do período'), empresa,
			cliente: z.number().int().positive().optional().describe('Código do cliente.'), texto: busca('Documento, cliente ou histórico.'), ...PAGINA,
		},
		async executar(consultar, a) {
			const r = await consultar('/contas_receber', {
				situacao: a.situacao, tipo_data: a.tipo_data, data_inicial: a.data_inicial, data_final: a.data_final, filial: a.empresa, cliente: a.cliente,
				// Só os títulos válidos: os agrupados em outro título contariam duas vezes na soma
				agrupamento: 'gerado', texto: a.texto, ordem: ordem('vencimento'), ...paginar(a),
			});
			return lista(r, a, (t) => ({
				...escolher(t, ['codigo', 'documento', 'parcela', 'empresa', 'cliente_codigo', 'cliente_nome', 'valor', 'valor_pago', 'acrescimos', 'vencimento', 'data_lancamento', 'data_pagamento', 'situacao', 'numero_nf']),
				vendedor: t.vendedor && t.vendedor.nome,
			}), { soma_valor: r.soma_valor });
		},
	},
	{
		nome: 'contas_a_pagar', titulo: 'Contas a pagar',
		descricao: 'Títulos a pagar, com a soma do valor de todos os filtrados (soma_valor, em reais), não só da página. Para os vencidos, use situacao "pendentes" e data_final de ontem.',
		entrada: {
			situacao: z.enum(['pendentes', 'pagos', 'todos', 'perdidos']).default('pendentes'),
			tipo_data: z.enum(['vencimento', 'lancamento', 'pagamento']).default('vencimento').describe('Data usada no período.'),
			data_inicial: data('Início do período'), data_final: data('Fim do período'), empresa, texto: busca('Fornecedor ou documento.'), ...PAGINA,
		},
		async executar(consultar, a) {
			const r = await consultar('/contas_pagar', {
				situacao: a.situacao, tipo_data: a.tipo_data, data_inicial: a.data_inicial, data_final: a.data_final, filial: a.empresa,
				texto: a.texto, ordem: ordem('vencimento'), ...paginar(a),
			});
			return lista(r, a, (t) => {
				const f = t.fornecedor && typeof t.fornecedor === 'object' ? t.fornecedor : {};
				return {
					...escolher(t, ['codigo', 'documento', 'parcela', 'valor', 'valor_pago', 'acrescimos', 'vencimento', 'data_lancamento', 'data_pagamento']),
					empresa: nomeEmpresa(t.filial), fornecedor_codigo: f.codigo, fornecedor: f.nome_fantasia || f.razao_social,
				};
			}, { soma_valor: r.soma_valor });
		},
	},
	{
		nome: 'vendas', titulo: 'Orçamentos, OS e pedidos de venda',
		descricao: 'Orçamentos de venda em aberto, ordens de serviço em aberto ou pedidos já aprovados, com o valor total dos filtrados (valor_total, em reais). Para o faturamento (notas emitidas), use faturamento_do_periodo.',
		entrada: {
			tipo: z.enum(['orcamentos', 'os', 'pedidos']).default('pedidos'), todas_as_situacoes: z.boolean().default(false).describe('Inclui os finalizados, reprovados e cancelados.'),
			tipo_data: z.enum(['cadastro', 'pedido', 'entrega']).default('cadastro').describe('Data usada no período.'),
			data_inicial: data('Início do período'), data_final: data('Fim do período'), empresa, cliente: z.number().int().positive().optional().describe('Código do cliente.'),
			texto: busca('Cliente, vendedor ou número.'), ...PAGINA,
		},
		async executar(consultar, a) {
			const r = await consultar('/pedidos_venda', {
				tela: a.tipo, situacao: a.todas_as_situacoes ? 'todas' : '', data_tipo: a.tipo_data, data_inicio: a.data_inicial, data_fim: a.data_final,
				filial: a.empresa, cliente: a.cliente, texto: a.texto, ordem: ordem('data_cadastro', 'desc'), ...paginar(a),
			});
			return lista(r, a, (v) => escolher(v, ['codigo', 'tipo_nome', 'empresa', 'situacao_nome', 'status_nome', 'cliente_codigo', 'cliente_nome', 'cliente_cidade', 'cliente_uf', 'vendedor_nome', 'data_cadastro', 'data_pedido', 'previsao_entrega', 'data_validade', 'dias_em_aberto', 'itens', 'servicos', 'total_geral']), { valor_total: r.valor_total });
		},
	},
	{
		nome: 'compras', titulo: 'Orçamentos e pedidos de compra',
		descricao: 'Orçamentos de compra (ainda não aprovados) ou pedidos de compra (aprovados em diante), com o valor total dos filtrados (valor_total, em reais).',
		entrada: {
			tipo: z.enum(['orcamento', 'pedido']).default('orcamento'),
			situacao: z.enum(['EA', 'AI', 'AP', 'FP', 'FI', 'RE', 'CA', 'BM']).optional().describe('EA em aberto, RE reprovado, AI aprovado, AP aprovado parcial, FP finalizado parcial, FI finalizado, BM baixado, CA cancelado. Sem ela, todas do tipo.'),
			data_inicial: data('Início do período'), data_final: data('Fim do período'), empresa, fornecedor: z.number().int().positive().optional().describe('Código do fornecedor.'),
			texto: busca('Fornecedor, comprador ou número.'), ...PAGINA,
		},
		async executar(consultar, a) {
			const r = await consultar('/orcamentos_compra', {
				tipo: a.tipo, situacao: a.situacao, data_inicio: a.data_inicial, data_fim: a.data_final, filial: a.empresa, fornecedor: a.fornecedor,
				texto: a.texto, ordem: ordem('data_cadastro', 'desc'), ...paginar(a),
			});
			return lista(r, a, (c) => escolher(c, ['codigo', 'empresa', 'situacao_nome', 'status_nome', 'fornecedor_codigo', 'fornecedor_nome', 'comprador_nome', 'data_cadastro', 'data_pedido', 'data_recebimento', 'dias_em_aberto', 'itens', 'total_geral']), { valor_total: r.valor_total });
		},
	},
	{
		nome: 'solicitacoes_de_compra', titulo: 'Solicitações de compra',
		descricao: 'Solicitações de compra de produtos e serviços, com a situação do atendimento e a compra vinculada.',
		entrada: {
			situacao: z.enum(['pendentes', 'aguardando', 'em_compra', 'atendida', 'rejeitada', 'todas']).default('pendentes').describe('pendentes = aguardando e em compra.'),
			somente_urgentes: z.boolean().default(false), data_inicial: data('Início do período'), data_final: data('Fim do período'), empresa,
			texto: busca('Número, produto, referência, solicitante ou observação.'), ...PAGINA,
		},
		async executar(consultar, a) {
			const situacao = { aguardando: 'W', em_compra: 'C', atendida: 'A', rejeitada: 'R' }[a.situacao] || a.situacao;
			const r = await consultar('/solicitacoes_compra', {
				situacao, urgente: a.somente_urgentes ? 'S' : '', data_inicio: a.data_inicial, data_fim: a.data_final, filial: a.empresa, texto: a.texto, ...paginar(a),
			});
			return lista(r, a, (s) => ({
				tipo: { P: 'produto', S: 'servico', N: 'sem_cadastro' }[s.tipo] || s.tipo,
				...escolher(s, ['codigo', 'data', 'empresa', 'solicitante_nome', 'descricao', 'referencia', 'unidade', 'quantidade', 'situacao_nome', 'urgente', 'data_expec_receb', 'data_prevista', 'observacao', 'motivo_rejeicao', 'compra_numero', 'compra_fornecedor', 'previsao_entrega', 'recebido_texto']),
			}));
		},
	},
	{
		nome: 'ordens_de_producao', titulo: 'Ordens de produção',
		descricao: 'Ordens de produção (PPCP) com o andamento das operações, atraso e previsão. O período é o da data de início.',
		entrada: {
			situacao: z.enum(['abertas', 'atrasadas', 'nao_iniciadas', 'em_producao', 'encerradas', 'todas']).default('abertas'), somente_urgentes: z.boolean().default(false),
			data_inicial: data('Início do período'), data_final: data('Fim do período'), empresa, texto: busca('Número, produto, referência ou cliente.'), ...PAGINA,
		},
		async executar(consultar, a) {
			const situacao = { nao_iniciadas: 'N', em_producao: 'P', encerradas: 'E', todas: '' }[a.situacao] ?? a.situacao;
			const r = await consultar('/ordens_producao/lista', {
				situacao, urgente: a.somente_urgentes ? 'S' : '', data_inicial: a.data_inicial, data_final: a.data_final, filial: a.empresa, texto: a.texto, ...paginar(a),
			});
			return lista(r, a, (o) => ({
				...escolher(o, ['codigo', 'cod_producao', 'produto', 'produto_descricao', 'referencia', 'unidade', 'quantidade', 'atrasada', 'dias_atraso', 'urgente', 'inicio', 'previsao', 'termino', 'ops_total', 'ops_concluidas', 'responsavel_nome']),
				situacao: { N: 'não iniciada', P: 'em produção', E: 'encerrada' }[o.situacao_calc] || o.situacao_calc,
			}));
		},
	},
];

const mes = (texto) => z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).describe(`${texto} (AAAA-MM)`);
const AGRUPAR = ['vendedor', 'cliente_fornecedor', 'mes', 'dia', 'ano', 'empresa', 'produto', 'grupo_produto', 'marca', 'forma_pagamento', 'uf', 'cidade', 'transacao', 'centro_custo', 'tipo_transacao'];

const PAINEIS = [
	{
		nome: 'dre_do_periodo', titulo: 'DRE gerencial',
		descricao: `DRE gerencial (resultado: receitas, custos, despesas e lucro) mês a mês, em reais, com o acumulado. Período de até ${TITULOS_MES} meses. Se a empresa tiver mais de um modelo de DRE e nenhum for informado, devolve a lista dos modelos: pergunte ao usuário qual usar.`,
		entrada: {
			mes_inicial: mes('Primeiro mês'), mes_final: mes('Último mês'), modelo: z.number().int().positive().optional().describe('Código do modelo de DRE.'),
			regime: z.enum(['competencia', 'pagamento', 'vencimento']).optional().describe('Sem ele, o padrão da empresa.'), empresa,
		},
		async executar(consultar, a) {
			let { modelo } = a;
			if (!modelo) {
				const r = await consultar('/dre_modelo', { ativo: 'S', limit: LIMITE_MAXIMO });
				const modelos = (r.data || []).map((m) => escolher(m, ['codigo', 'nome', 'descricao']));
				if (modelos.length !== 1) return { escolher_modelo: true, modelos };
				modelo = modelos[0].codigo;
			}
			const d = await consultar(`/dre_modelo/${encodeURIComponent(modelo)}/apurar`, { de: a.mes_inicial, ate: a.mes_final, regime: a.regime, filial: a.empresa });
			if (nadaAparece(d)) return { ...comRestricoes(d), modelo: escolher(d.modelo, ['codigo', 'nome']), linhas: [] };
			return {
				...comRestricoes(d), modelo: escolher(d.modelo, ['codigo', 'nome']), regime: d.filtros && d.filtros.regime, meses: d.periodos,
				linhas: (d.linhas || []).map((l) => escolher(l, ['nome', 'sinal', 'valores', 'percentuais', 'acumulado', 'percentual_acumulado'])), avisos: d.avisos,
			};
		},
	},
	{
		nome: 'faturamento_do_periodo', titulo: 'Faturamento',
		descricao: 'Faturamento pelas notas emitidas no período (até dois anos), em reais, agrupado por vendedor, cliente, mês, produto etc. O campo resumo traz o total geral. Por padrão considera só as saídas de venda; as devoluções ficam de fora (consulte-as com operacao "devolucoes").',
		entrada: {
			data_inicial: z.iso.date().describe('Início do período (AAAA-MM-DD)'), data_final: z.iso.date().describe('Fim do período (AAAA-MM-DD)'),
			agrupar: z.enum(AGRUPAR).default('mes').describe('centro_custo exige a permissão 146.01.'), operacao: z.enum(['vendas', 'devolucoes', 'todas']).default('vendas').describe('"todas" inclui compras e transferências: as entradas subtraem.'), empresa,
			cliente: z.number().int().positive().optional().describe('Código do cliente (buscar_clientes).'),
			transacoes: z.array(z.string().regex(/^\d{1,4}\/\d{1,6}$/)).max(50).optional().describe('Só estas transações, no formato empresa/código (ex.: "1/10"). Para descobrir, consulte antes com agrupar "transacao" e use o campo codigo.'),
			...PAGINA,
		},
		async executar(consultar, a) {
			const operacao = { vendas: { tipo_transacao: 'V', ent_sai: 'S' }, devolucoes: { tipo_transacao: 'D' }, todas: {} }[a.operacao];
			const r = await consultar('/resumo_faturamentos', { data_inicial: a.data_inicial, data_final: a.data_final, agrupar: a.agrupar, ...operacao, filial: a.empresa, cliente: a.cliente, transacoes: (a.transacoes || []).join(','), ...paginar(a) });
			const campos = ['notas', 'quantidade', 'produtos', 'servicos', 'desc_prod', 'desc_serv', 'total', 'total_nf', 'participacao'];
			return lista(r, a, (l) => escolher(l, ['codigo', 'nome', 'sub', ...campos]), { agrupamento: r.agrupamento, resumo: escolher(r.resumo, campos) });
		},
	},
	{
		nome: 'meu_acesso', titulo: 'Meu acesso',
		descricao: 'Quem está conectado, as empresas liberadas (com o código usado no filtro empresa) e, para cada consulta, se está liberada, o que fica de fora e como liberar. Use para responder "o que eu posso ver?", "por que não aparece?" e para descobrir o código de uma empresa.',
		entrada: {},
		executar: async (consultar) => escolher(await consultar('/assistentes/meu_acesso'), ['colaborador', 'empresas', 'consultas']),
	},
	{
		nome: 'meus_avisos', titulo: 'Meus avisos',
		descricao: 'Avisos do usuário no MaestriaTech (os do sino), dos mais novos para os mais antigos, com a quantidade de não lidos. Consultar não marca como lido.',
		entrada: { somente_nao_lidos: z.boolean().default(false), limite: PAGINA.limite },
		async executar(consultar, a) {
			const r = await consultar('/notificacao', { limit: a.somente_nao_lidos ? 100 : a.limite });
			const avisos = (r.data || []).filter((n) => !a.somente_nao_lidos || !n.lida).slice(0, a.limite);
			return { nao_lidos: r.nao_lidas, avisos: avisos.map((n) => escolher(n, ['titulo', 'mensagem', 'data', 'lida'])) };
		},
	},
];

// Registro -> consulta de resumo (a mesma da prévia das telas) e os campos que saem para o assistente
const ENDERECO = ['endereco', 'numero', 'complemento', 'bairro', 'cidade', 'estado', 'cep'];
const DETALHES = {
	cliente: ['/cliente/:id/resumo', ['codigo', 'nome', 'apelido', 'tipo', 'doc', 'ativo', 'bloqueado', 'bloqueio_motivo', 'telefone', 'celular', 'email', 'vendedor', 'rede_grupo', 'tabela_precos', 'forma_pagamento', ...ENDERECO, 'data_cadastro', 'contato', 'compras', 'financeiro']],
	fornecedor: ['/fornecedor/:id/resumo', ['codigo', 'razao_social', 'nome_fantasia', 'tipo', 'cnpj', 'ativo', 'telefone', 'celular', 'email', ...ENDERECO, 'transportadora', 'data_cadastro', 'contato', 'compras', 'financeiro', 'credito', 'avaliacao']],
	produto: ['/produto/:id/resumo', ['codigo', 'descricao', 'referencia', 'num_fabricante', 'ativo', 'grupo', 'subgrupo', 'marca', 'ncm', 'estoque_min', 'estoque_max', 'unidade_preco', 'precos', 'estoque', 'estoque_atual', 'estoque_total', 'custos', 'ultima_compra', 'ultima_venda', 'orcamentos_abertos']],
	conta_a_receber: ['/contas_receber/:id/resumo', ['codigo', 'documento', 'parcela', 'empresa', 'cliente', 'valor', 'valor_pago', 'juros', 'desconto', 'acrescimo', 'multa', 'vencimento', 'lancamento', 'competencia', 'data_pagamento', 'situacao', 'historico', 'plano', 'centro_custo', 'tipo_recebimento', 'vendedor', 'projeto', 'promessa', 'cobranca', 'nota', 'ultimo_historico']],
	conta_a_pagar: ['/contas_pagar/:id/resumo', ['codigo', 'documento', 'parcela', 'empresa', 'fornecedor', 'valor', 'valor_pago', 'juros', 'desconto', 'multa', 'vencimento', 'lancamento', 'competencia', 'data_pagamento', 'situacao', 'historico', 'plano', 'centro_custo', 'tipo_pagamento', 'aprovado', 'aprovador', 'data_aprovacao', 'nota']],
	venda: ['/pedidos_venda/:id/resumo', ['codigo', 'entidade', 'empresa', 'situacao_nome', 'status_nome', 'data_cadastro', 'data_pedido', 'data_validade', 'previsao_entrega', 'data_entrega', 'data_cancelamento', 'cliente_codigo', 'cliente_nome', 'cliente_documento', 'cliente_cidade', 'cliente_uf', 'vendedor_nome', 'forma_pagamento', 'transportadora', 'valores', 'itens', 'servicos', 'parcelas', 'quantidades', 'faturado', 'separado', 'observacoes']],
	compra: ['/orcamentos_compra/:id/resumo', ['codigo', 'tipo', 'situacao_nome', 'empresa', 'fornecedor', 'comprador', 'solicitante', 'data_cadastro', 'data_pedido', 'data_cancelamento', 'entrega', 'aprovacao', 'valores', 'forma_pagamento', 'itens', 'total_itens', 'parcelas', 'observacoes_texto', 'notas']],
	solicitacao_de_compra: ['/solicitacoes_compra/:id/resumo', null],
	solicitacao_de_servico: ['/solicitacoes_compra/servico/:id/resumo', null],
	solicitacao_sem_cadastro: ['/solicitacoes_compra/sem_cadastro/:id/resumo', null],
	ordem_de_producao: ['/ordens_producao/:id/resumo', ['codigo', 'cod_producao', 'empresa', 'produto', 'produto_descricao', 'referencia', 'unidade', 'quantidade', 'atrasada', 'dias_atraso', 'urgente', 'inicio', 'previsao', 'termino', 'responsavel_nome', 'observacoes', 'pedidos', 'consumo', 'operacoes', 'apontamentos']],
};
const DA_SOLICITACAO = ['codigo', 'data', 'empresa', 'solicitante_nome', 'descricao', 'referencia', 'unidade', 'quantidade', 'data_expec_receb', 'data_prevista', 'justificativa_urgencia', 'urgente', 'observacao', 'situacao_nome', 'motivo_rejeicao', 'estoque', 'ultima_compra', 'compra', 'atendimento'];

/** Os blocos que o usuário não pode ver ({ bloqueado, mensagem }) viram restrições, no mesmo formato das listagens. */
function detalhe(resposta, campos) {
	const restricoes = [...(resposta.restricoes || [])];
	const saida = {};
	for (const [campo, valor] of Object.entries(escolher(resposta, campos))) {
		if (valor && valor.bloqueado === true) restricoes.push(restricaoDoAviso(campo, valor.mensagem));
		else saida[campo] = valor;
	}
	// O financeiro só dos próprios títulos já está nas restrições
	if (saida.financeiro) saida.financeiro = { ...saida.financeiro, so_os_seus: undefined };
	return { ...comRestricoes({ restricoes }), ...saida };
}

const DETALHE = {
	nome: 'detalhar_registro', titulo: 'Detalhe de um registro',
	descricao: 'Detalhe de um registro pelo código devolvido nas outras ferramentas: cliente (com a posição financeira e as compras), fornecedor, produto (preços e estoque por setor), título, venda (orçamento, OS ou pedido, com itens e parcelas), compra, solicitação ou ordem de produção.',
	entrada: {
		tipo: z.enum(Object.keys(DETALHES)),
		codigo: z.union([z.number().int().positive(), z.string().regex(/^[A-Za-z0-9]{1,60}$/)]).describe('O campo "codigo" do registro.'),
	},
	async executar(consultar, a) {
		const [caminho, campos] = DETALHES[a.tipo];
		return detalhe(await consultar(caminho.replace(':id', encodeURIComponent(a.codigo))), campos || DA_SOLICITACAO);
	},
};

module.exports = { FERRAMENTAS: [...LISTAS, ...PAINEIS, DETALHE], DETALHES, LIMITE_MAXIMO };
