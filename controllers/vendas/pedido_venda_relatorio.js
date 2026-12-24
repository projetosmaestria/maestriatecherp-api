const bancoEmpresa = require('../../utils/banco_empresa');
const regras = require('../../services/vendas/relatorio_orcamentos');
const { consultar, pode, semPermissao, PERMISSAO, SITUACOES, TIPOS, numero, consultaDaTela } = require('./pedido_venda').interno;

/*
 * GET /pedidos_venda/relatorio — relatório personalizado de Vendas > Orçamentos, Ordens de serviço e Pedidos (botão
 * Imprimir da consulta de orçamentos do SAX desktop, TFRM_RelatorioOrcamentos). Os filtros da listagem (tela,
 * situação, texto, empresa, vendedor, cliente, status, datas, filtro avançado, codigos) valem como na grid, com a mesma
 * visibilidade; as opções e os filtros próprios do relatório estão em services/vendas/relatorio_orcamentos.js.
 * Permissões do desktop: Relatórios 017.08 (019.07 em pedidos); sem "Visualizar relatório de outros vendedores"
 * (017.47 / 019.26) só os registros do próprio usuário (u_relatorioOrcamentos.pas 2040-2060); custo e margem com
 * "Visualizar custos e margens no relatório" (017.42 / 019.23).
 * Ordens de serviço (também o relatorioOrdemServico.fr3 do desktop): entram as em aberto e as que já viraram pedido; quem
 * consulta as que viraram pedido (019.04) precisa também da 019.26 e da 019.23 para outros vendedores e para a margem.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;

function permissoes(tela) {
	const pedido = tela === 'pedidos';
	const caminho = (pedido ? PERMISSAO.relatorios_pedidos : PERMISSAO.relatorios_orcamentos).caminho;
	return pedido
		? {
			relatorio: PERMISSAO.relatorios_pedidos,
			outros: { codigo: '019.26', nome: 'Visualizar relatório de outros vendedores/técnicos', caminho },
			margem: { codigo: '019.23', nome: 'Visualizar Custos e Margens no Relatório', caminho },
		}
		: {
			relatorio: PERMISSAO.relatorios_orcamentos,
			outros: { codigo: '017.47', nome: 'Visualizar relatório de outros vendedores/técnicos', caminho },
			margem: { codigo: '017.42', nome: 'Visualizar Custos e Margens no Relatório', caminho },
		};
}

/** Primeira permissão que falta para ver algo ('outros' ou 'margem') no relatório da tela; null quando tem todas. */
async function permissaoQueFalta(req, tela, qual) {
	const exigidas = [permissoes(tela)[qual]];
	if (tela === 'os' && await pode(PERMISSAO.consultar_pedidos_os, req)) exigidas.push(permissoes('pedidos')[qual]);
	for (const p of exigidas) if (!(await pode(p, req))) return p;
	return null;
}

// Técnico da OS: o da execução; sem ele, o técnico (colaborador do tipo T) vinculado à OS, como o relatório do desktop
const TECNICO_SQL = () => `COALESCE((SELECT COALESCE(NULLIF(TRIM(te.NOME), ''), TRIM(te.APELIDO)) FROM ${PUB()}.cad_vend te WHERE te.CODIGO = c.TECNICO_EXECUCAO_OS_ID AND te.CODIGO > 0),
			       (SELECT COALESCE(NULLIF(TRIM(tv.NOME), ''), TRIM(tv.APELIDO)) FROM ${PRI()}.vend_orca vo JOIN ${PUB()}.cad_vend tv ON tv.CODIGO = vo.VENDEDOR
			         WHERE vo.ORCAMENTO = c.CODIGO AND tv.TIPO = 'T' ORDER BY vo.SEQ, vo.CODIGO LIMIT 1))`;

const COLUNA_DATA = { validade: 'c.DATA_VALIDADE', previsao: 'c.PREVISAO_ENTREGA', aprovacao: 'c.DATA_APROV' };
const dataSql = (coluna, apelido) => `IF(${coluna} > '1900-01-01', DATE_FORMAT(${coluna}, '%Y-%m-%d'), NULL) AS ${apelido}`;
const blocos = (lista, n = 1000) => Array.from({ length: Math.ceil(lista.length / n) }, (_, i) => lista.slice(i * n, (i + 1) * n));

/** Custo dos produtos e dos serviços por registro (como o desktop: custo médio gravado no item × quantidade). */
async function custos(codigos) {
	const mapa = new Map();
	if (!codigos.length) return mapa;
	const [par] = await consultar(`SELECT INDICE indice FROM ${PRI()}.parametros LIMIT 1`).catch(() => [{ indice: 0 }]);
	const indice = numero(par && par.indice) > 0 ? numero(par.indice) : 1;
	for (const lote of blocos(codigos)) {
		for (const x of await consultar(`
			SELECT po.ORCAMENTO o, SUM(IF(p.INDEXADO = 'S', po.CUSTO_MEDIO * :indice, po.CUSTO_MEDIO) * po.QUANTIDADE) custo
			  FROM ${PRI()}.pro_orca po LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = po.PRODUTO
			 WHERE po.ORCAMENTO IN (:lote) GROUP BY po.ORCAMENTO`, { lote, indice })) {
			mapa.set(Number(x.o), { produtos: numero(x.custo), servicos: 0 });
		}
		for (const x of await consultar(`SELECT ORCAMENTO o, SUM(CUSTO_MEDIO * QUANTIDADE) custo FROM ${PRI()}.ser_orca WHERE ORCAMENTO IN (:lote) GROUP BY ORCAMENTO`, { lote })) {
			const atual = mapa.get(Number(x.o)) || { produtos: 0, servicos: 0 };
			atual.servicos = numero(x.custo);
			mapa.set(Number(x.o), atual);
		}
	}
	return mapa;
}

/** Produtos e serviços dos registros (analítico com "Exibir produtos/serviços"). */
async function itens(codigos, o, comCusto, indice) {
	const produtos = new Map();
	const servicos = new Map();
	const filtroItens = regras.condicaoItens(o.itens);
	for (const lote of blocos(codigos)) {
		if (o.exibir_produtos) {
			for (const x of await consultar(`
				SELECT po.ORCAMENTO o, po.SEQUENCIA sequencia, po.PRODUTO produto, TRIM(p.DESCRICAO) descricao, TRIM(p.REFERENCIA) referencia,
				       TRIM(po.UNIDADE) unidade, po.QUANTIDADE quantidade, po.UNITARIO unitario, po.DESCONTO desconto,
				       po.QUANTIDADE * po.UNITARIO - po.DESCONTO total, po.QTDE_SEPARADA separado, po.QTDE_FATURADA faturado,
				       IF(p.INDEXADO = 'S', po.CUSTO_MEDIO * :indice, po.CUSTO_MEDIO) * po.QUANTIDADE custo
				  FROM ${PRI()}.pro_orca po LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = po.PRODUTO
				 WHERE po.ORCAMENTO IN (:lote)${filtroItens ? ` AND ${filtroItens}` : ''}${o.produto ? ' AND po.PRODUTO = :produto' : ''}
				 ORDER BY po.ORCAMENTO, po.SEQUENCIA`, { lote, indice, produto: o.produto })) {
				const l = produtos.get(Number(x.o)) || [];
				l.push({
					sequencia: Number(x.sequencia), produto: Number(x.produto), descricao: x.descricao || '', referencia: x.referencia || '', unidade: x.unidade || '',
					quantidade: numero(x.quantidade), unitario: numero(x.unitario), desconto: numero(x.desconto), total: numero(x.total),
					separado: numero(x.separado), faturado: numero(x.faturado), ...(comCusto ? { custo: numero(x.custo) } : {}),
				});
				produtos.set(Number(x.o), l);
			}
		}
		if (o.exibir_servicos) {
			for (const x of await consultar(`
				SELECT s.ORCAMENTO o, s.SEQUENCIA sequencia, s.SERVICO servico, TRIM(d.APLICACAO) descricao, s.QUANTIDADE quantidade,
				       s.UNITARIO unitario, s.DESCONTO desconto, s.QUANTIDADE * s.UNITARIO - s.DESCONTO total, s.CUSTO_MEDIO * s.QUANTIDADE custo
				  FROM ${PRI()}.ser_orca s LEFT JOIN ${PUB()}.cad_serv d ON d.CODIGO = s.SERVICO
				 WHERE s.ORCAMENTO IN (:lote) ORDER BY s.ORCAMENTO, s.SEQUENCIA`, { lote })) {
				const l = servicos.get(Number(x.o)) || [];
				l.push({
					sequencia: Number(x.sequencia), servico: Number(x.servico), descricao: x.descricao || '', quantidade: numero(x.quantidade),
					unitario: numero(x.unitario), desconto: numero(x.desconto), total: numero(x.total), ...(comCusto ? { custo: numero(x.custo) } : {}),
				});
				servicos.set(Number(x.o), l);
			}
		}
	}
	return { produtos, servicos };
}

/** GET /pedidos_venda/relatorio */
module.exports.relatorio = async function (req, res) {
	try {
		const tela = String(req.query.tela || 'orcamentos');
		const perm = permissoes(tela);
		if (!(await pode(perm.relatorio, req))) return semPermissao(res, `gerar relatórios de ${tela === 'pedidos' ? 'pedidos' : tela === 'os' ? 'ordens de serviço' : 'orçamentos'}`, perm.relatorio);
		const o = regras.opcoes(req.query);
		const comMargem = o.margem;
		const semMargem = comMargem ? await permissaoQueFalta(req, tela, 'margem') : null;
		if (semMargem) return semPermissao(res, 'ver custos e margens no relatório', semMargem);

		const consulta = await consultaDaTela(req, res, tela === 'os' ? 'os_todas' : tela);
		if (!consulta) return;
		const filtros = [consulta.onde];
		const valores = { ...consulta.valores };
		// Sem 017.47 / 019.26: só os registros do próprio usuário (o desktop fixa o vendedor no logado)
		const outros = !(await permissaoQueFalta(req, tela, 'outros'));
		if (!outros) { filtros.push(tela === 'os' ? '(c.VENDEDOR = :relUsuario OR c.TECNICO_EXECUCAO_OS_ID = :relUsuario OR c.TECNICO_ORCAMENTO_OS_ID = :relUsuario)' : 'c.VENDEDOR = :relUsuario'); valores.relUsuario = Number(req.userId) || 0; }
		const extras = regras.condicoes(o, { pub: PUB(), pri: PRI() });
		filtros.push(...extras.filtros);
		Object.assign(valores, extras.valores);
		const onde = filtros.join(' AND ');

		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${PRI()}.cad_orca c ${consulta.juncoes} WHERE ${onde}`, valores);
		if (req.query.somente_total === '1') return res.json({ total: Number(total), outros_vendedores: outros });
		if (Number(total) > regras.LIMITE) {
			return res.status(422).json({ message: `O relatório tem ${Number(total).toLocaleString('pt-BR')} registros; o limite é ${regras.LIMITE.toLocaleString('pt-BR')}. Use mais filtros (período, empresa, situação).` });
		}

		const exibirOrdem = o.exibir_nome.startsWith('fantasia') ? "COALESCE(NULLIF(TRIM(cl.APELIDO), ''), TRIM(cl.NOME))" : 'TRIM(cl.NOME)';
		const linhas = await consultar(`
			SELECT c.CODIGO codigo, c.TIPO tipo, c.SITUACAO situacao, c.FILIAL filial, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) empresa,
			       DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') data_cadastro, ${dataSql(COLUNA_DATA[o.data_exibir], 'data_exibir')},
			       c.CLIENTE cliente_codigo, TRIM(cl.NOME) cliente_nome, TRIM(cl.APELIDO) cliente_apelido, TRIM(cl.CPF) cliente_documento,
			       TRIM(cl.CIDADE) cliente_cidade, UPPER(TRIM(cl.ESTADO)) cliente_uf, ${exibirOrdem} cliente_exibir_ordem,
			       c.VENDEDOR vendedor_codigo, COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) vendedor_nome,
			       c.STATUS status_codigo, TRIM(st.DESCRICAO) status_nome, c.TIPO_PEDIDO tipo_pedido_codigo, TRIM(tp.TIPO) tipo_pedido_nome,
			       ${tela === 'os' ? `c.TIPO_OS tipo_os_codigo, TRIM(tos.DESCRICAO) tipo_os_nome, ${TECNICO_SQL()} tecnico_nome,` : ''}
			       c.TOTAL_PRODUTOS total_produtos, c.TOTAL_SERVICOS total_servicos, c.DESC_PROD desc_prod, c.DESC_SERV desc_serv, c.TOTAL_GERAL total_geral,
			       IF(c.DESTACAR = 'S', 'S', 'N') destacar, IF(c.PRONTA_ENTREGA = 'S', 'S', 'N') pronta_entrega
			  FROM ${PRI()}.cad_orca c ${consulta.juncoes}
			  LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = c.FILIAL
			  LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = c.STATUS AND c.STATUS > 0
			  LEFT JOIN ${PUB()}.tipos_pedidos tp ON tp.CODIGO = c.TIPO_PEDIDO AND c.TIPO_PEDIDO > 0
			  ${tela === 'os' ? `LEFT JOIN ${PUB()}.tipos_os tos ON tos.CODIGO = c.TIPO_OS AND c.TIPO_OS > 0` : ''}
			 WHERE ${onde}
			 ORDER BY ${regras.ordemSql(o, 'c.DATA_CADASTRO')}`, valores);

		const codigos = linhas.map((l) => Number(l.codigo));
		const mapaCustos = comMargem ? await custos(codigos) : new Map();
		const [par] = comMargem && o.exibir_produtos ? await consultar(`SELECT INDICE indice FROM ${PRI()}.parametros LIMIT 1`).catch(() => [{}]) : [{}];
		const indice = numero(par && par.indice) > 0 ? numero(par.indice) : 1;
		const { produtos, servicos } = (o.exibir_produtos || o.exibir_servicos) ? await itens(codigos, o, comMargem, indice) : { produtos: new Map(), servicos: new Map() };

		let semCusto = 0;
		const registros = linhas.map((l) => {
			const custo = mapaCustos.get(Number(l.codigo)) || { produtos: 0, servicos: 0 };
			const r = {
				...l,
				tipo_nome: TIPOS[l.tipo] || l.tipo,
				situacao_nome: SITUACOES[l.situacao] || l.situacao,
				cliente_exibir: regras.nomeCliente(l, o.exibir_nome),
				total_produtos: numero(l.total_produtos), total_servicos: numero(l.total_servicos), desc_prod: numero(l.desc_prod),
				desc_serv: numero(l.desc_serv), total_geral: numero(l.total_geral), custo_produtos: custo.produtos, custo_servicos: custo.servicos,
			};
			delete r.cliente_exibir_ordem;
			const m = regras.margem(r);
			r.liquido = m.liquido;
			if (comMargem) {
				Object.assign(r, { custo: m.custo, margem: m.margem, margem_perc: m.margem_perc });
				if (!(m.custo > 0) && m.liquido > 0) semCusto += 1;
			} else {
				delete r.custo_produtos;
				delete r.custo_servicos;
			}
			if (o.exibir_produtos) r.produtos = produtos.get(Number(l.codigo)) || [];
			if (o.exibir_servicos) r.servicos = servicos.get(Number(l.codigo)) || [];
			return r;
		});
		const { grupos, total: totais } = regras.agrupar(registros, o.agrupar);
		if (!comMargem) {
			for (const g of [...grupos, totais]) { delete g.custo; delete g.margem; delete g.margem_perc; }
		}
		res.json({
			total: registros.length, opcoes: o, descricao_opcoes: regras.descreverOpcoes(o), margem: comMargem, sem_custo: semCusto,
			outros_vendedores: outros, grupos, totais,
			data: o.tipo === 'sintetico' ? [] : registros,
		});
	} catch (erro) {
		console.error('Erro ao montar o relatório de vendas:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao montar o relatório.' });
	}
};
