const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const filtrosProjeto = require('./projeto_filtros');
const { CUSTO_ESTIMADO_SQL } = require('./projeto_resumo');
const saude = require('../../utils/projeto_saude');

/*
 * Colunas da grid e campos do filtro avançado de Projetos > Resumo dos projetos (GET /projeto/resumo_projetos,
 * controllers/geral/projeto_carteira.js), o equivalente do TFRM_ConsultaResumoProjeto do desktop: uma linha por
 * projeto com orçamentos/pedidos faturados e não faturados, vendas, a pagar/pago e a receber/recebido.
 *
 * A consulta é publico.projeto (apelido "projeto") ligada às tabelas derivadas de controllers/geral/projeto_resumo.js:
 * pg (contas a pagar), rc (contas a receber), vd (orçamentos/pedidos), op (ordens de produção) e at (atividades).
 * Cada bloco só entra com a permissão da tela de origem; sem ela, as colunas e os campos do bloco ficam fora do
 * catálogo (`permissao`) e a consulta devolve null. Mantenha COLUNAS e CAMPOS alinhados.
 *
 * Permissões dos blocos: pagar 115.01; receber 102.01; vendas 017.03 ou 019.03; ops 424.01; atividades 1033.01;
 * saldo (recebido − pago) exige pagar e receber.
 *
 * Indicadores do portfólio (gestão de projetos, etapa 6, decisões 11, 12 e 15): saúde, motivo, % físico, % financeiro,
 * próximo marco, horas do mês, tarefas e marcos vencidos e desvio da linha de base, de utils/projeto_saude.js (a
 * mesma fonte do Painel do projeto e da tela inicial). Ficam em INDICADORES (`indicador: true`): a listagem só junta as
 * tabelas derivadas (sdt, sda, sdv, sdp, sdb) e só calcula a coluna quando ela é pedida em `colunas`, ordenada, usada
 * no filtro `saude` ou no filtro avançado. Valem para quem vê o projeto (1023.01); o título do próximo marco só para
 * quem vê as tarefas do projeto.
 */

const PUB = () => bancoEmpresa.banco('publico');
const BLOCO = { pagar: '115.01', receber: '102.01', ops: '424.01', atividades: '1033.01' };

const HOJE_SQL = 'CURDATE()';
/** Expressões das colunas (dentro da consulta da listagem). `hoje`: data literal 'AAAA-MM-DD'. */
function expressoes(hoje = HOJE_SQL) {
	// Datas nulas viram "não preenchida" (nunca NULL), para o NOT funcionar
	const atrasado = `(projeto.DATA_FIM_ESTIMADO IS NOT NULL AND projeto.DATA_FIM_ESTIMADO > '1900-01-01' AND projeto.DATA_FIM_ESTIMADO < ${hoje} AND NOT (projeto.DATA_FIM_REAL IS NOT NULL AND projeto.DATA_FIM_REAL > '1900-01-01'))`;
	return {
		atrasado,
		dias_atraso: `IF(${atrasado}, DATEDIFF(${hoje}, projeto.DATA_FIM_ESTIMADO), 0)`,
		// Decisão 12: pedidos = aprovados, faturados e com baixa manual; a faturar = aprovados (AI/AP); orçamentos em
		// aberto e reprovados à parte; vendas = valor vendido (pedidos); faturado pelas notas de venda
		pedidos_faturados: 'COALESCE(vd.faturados, 0)',
		pedidos_nao_faturados: 'COALESCE(vd.aprovados, 0)',
		pedidos_total: 'COALESCE(vd.pedidos, 0)',
		pedidos_cancelados: 'COALESCE(vd.cancelados, 0)',
		pedidos_baixa_manual: 'COALESCE(vd.baixa_manual, 0)',
		orcamentos_abertos: 'COALESCE(vd.em_aberto, 0)',
		valor_orcamentos_abertos: 'COALESCE(vd.valor_em_aberto, 0)',
		orcamentos_reprovados: 'COALESCE(vd.reprovados, 0)',
		vendas_total: 'COALESCE(vd.valor_vendido, 0)',
		vendas_faturadas: 'COALESCE(vd.valor_faturados, 0)',
		vendas_nao_faturadas: 'COALESCE(vd.valor_aprovados, 0)',
		faturado_nf: 'COALESCE(vd.valor_faturado_nf, 0)',
		a_pagar: 'COALESCE(pg.aberto, 0)', pago: 'COALESCE(pg.pago, 0)', pagar_vencido: 'COALESCE(pg.vencido, 0)', total_pagar: 'COALESCE(pg.total, 0)',
		a_receber: 'COALESCE(rc.aberto, 0)', recebido: 'COALESCE(rc.pago, 0)', receber_vencido: 'COALESCE(rc.vencido, 0)', total_receber: 'COALESCE(rc.total, 0)',
		saldo: '(COALESCE(rc.pago, 0) - COALESCE(pg.pago, 0))',
		custo_estimado: CUSTO_ESTIMADO_SQL(),
		custo_estourado: `IF(${CUSTO_ESTIMADO_SQL()} > 0 AND COALESCE(pg.pago, 0) > ${CUSTO_ESTIMADO_SQL()}, 'S', 'N')`,
		ops_total: 'COALESCE(op.total, 0)', ops_abertas: 'COALESCE(op.abertas, 0)', ops_atrasadas: 'COALESCE(op.atrasadas, 0)',
		atividades_total: 'COALESCE(at.total, 0)', atividades_vencidas: 'COALESCE(at.vencidas, 0)', atividades_concluidas: 'COALESCE(at.concluidas, 0)',
	};
}
// Bloco de origem de cada expressão (para devolver null quando o bloco está bloqueado)
const BLOCO_DA_EXPRESSAO = {
	pedidos_faturados: 'vendas', pedidos_nao_faturados: 'vendas', pedidos_total: 'vendas', pedidos_cancelados: 'vendas', vendas_total: 'vendas',
	vendas_faturadas: 'vendas', vendas_nao_faturadas: 'vendas', pedidos_baixa_manual: 'vendas', orcamentos_abertos: 'vendas',
	valor_orcamentos_abertos: 'vendas', orcamentos_reprovados: 'vendas', faturado_nf: 'vendas',
	a_pagar: 'pagar', pago: 'pagar', pagar_vencido: 'pagar', total_pagar: 'pagar', custo_estourado: 'pagar',
	a_receber: 'receber', recebido: 'receber', receber_vencido: 'receber', total_receber: 'receber',
	saldo: ['pagar', 'receber'],
	ops_total: 'ops', ops_abertas: 'ops', ops_atrasadas: 'ops',
	atividades_total: 'atividades', atividades_vencidas: 'atividades', atividades_concluidas: 'atividades',
};

/*
 * Colunas da grid (todas vêm na resposta: `dado` = campo da linha; `ordem` = chave aceita em `ordem`).
 * Tipos próprios da tela (desenhados no front): projeto (descrição + cliente), status (selo com a cor), papel, prazo.
 */
function colunas() {
	const c = (rotulo, grupo, tipo, dado, extra = {}) => ({ rotulo, grupo, tipo, dado, ordem: dado, ...extra });
	return {
		codigo: c('Cód.', 'Projeto', 'numero', 'codigo', { padrao: true }),
		projeto: c('Projeto', 'Projeto', 'projeto', 'descricao', { fixa: true, padrao: true }),
		status: c('Status', 'Projeto', 'status', 'status_nome', { padrao: true }),
		cliente: c('Cliente', 'Projeto', 'texto', 'cliente_nome'),
		cidade_cliente: c('Cidade do cliente', 'Projeto', 'texto', 'cliente_cidade'),
		responsavel: c('Responsável', 'Projeto', 'texto', 'responsavel_nome', { padrao: true }),
		papel: c('Meu papel', 'Projeto', 'papel', 'papel'),
		data_cadastro: c('Cadastro', 'Projeto', 'data', 'data_cadastro'),
		inicio_estimado: c('Início estimado', 'Prazos', 'data', 'inicio_estimado'),
		fim_estimado: c('Fim estimado', 'Prazos', 'prazo', 'fim_estimado', { padrao: true }),
		inicio_real: c('Início real', 'Prazos', 'data', 'inicio_real'),
		fim_real: c('Fim real', 'Prazos', 'data', 'fim_real'),
		dias_atraso: c('Dias de atraso', 'Prazos', 'numero', 'dias_atraso'),
		pedidos_faturados: c('Pedidos faturados', 'Orçamentos e pedidos', 'numero', 'pedidos_faturados', { padrao: true, bloco: 'vendas' }),
		pedidos_nao_faturados: c('Pedidos a faturar', 'Orçamentos e pedidos', 'numero', 'pedidos_nao_faturados', { padrao: true, bloco: 'vendas' }),
		pedidos_total: c('Total de pedidos', 'Orçamentos e pedidos', 'numero', 'pedidos_total', { bloco: 'vendas' }),
		pedidos_baixa_manual: c('Pedidos com baixa manual', 'Orçamentos e pedidos', 'numero', 'pedidos_baixa_manual', { bloco: 'vendas' }),
		orcamentos_abertos: c('Orçamentos em aberto', 'Orçamentos e pedidos', 'numero', 'orcamentos_abertos', { bloco: 'vendas' }),
		valor_orcamentos_abertos: c('Valor dos orçamentos em aberto', 'Orçamentos e pedidos', 'moeda', 'valor_orcamentos_abertos', { bloco: 'vendas' }),
		orcamentos_reprovados: c('Orçamentos reprovados', 'Orçamentos e pedidos', 'numero', 'orcamentos_reprovados', { bloco: 'vendas' }),
		vendas_total: c('Total vendido', 'Orçamentos e pedidos', 'moeda', 'vendas_total', { padrao: true, bloco: 'vendas' }),
		vendas_faturadas: c('Vendas faturadas', 'Orçamentos e pedidos', 'moeda', 'vendas_faturadas', { bloco: 'vendas' }),
		vendas_nao_faturadas: c('Vendas a faturar', 'Orçamentos e pedidos', 'moeda', 'vendas_nao_faturadas', { bloco: 'vendas' }),
		faturado_nf: c('Faturado pelas notas', 'Orçamentos e pedidos', 'moeda', 'faturado_nf', { bloco: 'vendas' }),
		a_pagar: c('A pagar', 'Contas a pagar', 'moeda', 'a_pagar', { padrao: true, bloco: 'pagar' }),
		pago: c('Pago', 'Contas a pagar', 'moeda', 'pago', { padrao: true, bloco: 'pagar' }),
		pagar_vencido: c('A pagar vencido', 'Contas a pagar', 'moeda', 'pagar_vencido', { bloco: 'pagar' }),
		a_receber: c('A receber', 'Contas a receber', 'moeda', 'a_receber', { padrao: true, bloco: 'receber' }),
		recebido: c('Recebido', 'Contas a receber', 'moeda', 'recebido', { padrao: true, bloco: 'receber' }),
		receber_vencido: c('A receber vencido', 'Contas a receber', 'moeda', 'receber_vencido', { bloco: 'receber' }),
		saldo: c('Saldo (recebido − pago)', 'Resultado', 'moeda', 'saldo', { padrao: true, bloco: ['pagar', 'receber'] }),
		custo_estimado: c('Custo estimado (planejamento ou atividades)', 'Planejamento', 'moeda', 'custo_estimado'),
		custo_estourado: c('Custo acima do estimado', 'Planejamento', 'sn', 'custo_estourado', { bloco: 'pagar' }),
		receita_estimada: c('Receita estimada (%)', 'Planejamento', 'numero', 'receita_estimada'),
		ops_abertas: c('OPs abertas', 'Produção', 'numero', 'ops_abertas', { bloco: 'ops' }),
		ops_atrasadas: c('OPs atrasadas', 'Produção', 'numero', 'ops_atrasadas', { bloco: 'ops' }),
		atividades_total: c('Atividades', 'Atividades', 'numero', 'atividades_total', { bloco: 'atividades' }),
		atividades_vencidas: c('Atividades vencidas', 'Atividades', 'numero', 'atividades_vencidas', { bloco: 'atividades' }),
		ativo: c('Situação', 'Projeto', 'situacao', 'ativo'),
		// Andamento (etapa 6): calculados só quando pedidos
		saude: c('Saúde', 'Andamento', 'saude', 'saude_nome', { padrao: true, ordem: 'saude_ordem', indicador: true }),
		saude_motivo: c('Motivo da saúde', 'Andamento', 'texto', 'saude_motivo', { ordem: false, indicador: true }),
		fisico: c('% físico', 'Andamento', 'percentual', 'fisico', { padrao: true, indicador: true }),
		financeiro: c('% financeiro (custo realizado ÷ estimado)', 'Andamento', 'percentual', 'financeiro', { indicador: true }),
		proximo_marco: c('Próximo marco', 'Andamento', 'texto', 'proximo_marco', { ordem: false, indicador: true }),
		proximo_marco_data: c('Data do próximo marco', 'Andamento', 'data', 'proximo_marco_data', { indicador: true }),
		horas_mes: c('Horas apontadas no mês', 'Andamento', 'numero', 'horas_mes', { indicador: true, unidade: 'h' }),
		tarefas_vencidas: c('Tarefas vencidas', 'Andamento', 'numero', 'tarefas_vencidas', { indicador: true }),
		marcos_vencidos: c('Marcos vencidos', 'Andamento', 'numero', 'marcos_vencidos', { indicador: true }),
		desvio_base: c('Desvio da linha de base (dias)', 'Andamento', 'numero', 'desvio_base', { indicador: true, unidade: 'dias' }),
	};
}

/** Chaves das colunas de andamento (etapa 6) e a expressão de cada uma (sobre projeto + derivadas de projeto_saude). */
function indicadores(hoje = HOJE_SQL) {
	const e = saude.expressoes(hoje);
	return {
		saude: e.saude, saude_motivo: null, fisico: e.fisico, financeiro: e.financeiro, proximo_marco: null,
		proximo_marco_data: e.proximo_marco_data, horas_mes: e.horas_mes, tarefas_vencidas: e.tarefas_vencidas,
		marcos_vencidos: e.marcos_vencidos, desvio_base: e.desvio_base,
	};
}
const INDICADORES = ['saude', 'saude_motivo', 'fisico', 'financeiro', 'proximo_marco', 'proximo_marco_data', 'horas_mes', 'tarefas_vencidas', 'marcos_vencidos', 'desvio_base'];

/** Campos do filtro avançado (expressões sobre a consulta da listagem). */
function campos(hoje = HOJE_SQL) {
	const e = expressoes(hoje);
	const s = saude.expressoes(hoje);
	const d = (coluna) => `NULLIF(${coluna}, '0000-00-00')`;
	return {
		codigo: { rotulo: 'Código', grupo: 'Projeto', tipo: 'numero', sql: 'projeto.ID_PROJETO' },
		descricao: { rotulo: 'Descrição', grupo: 'Projeto', tipo: 'texto', sql: 'projeto.DESCRICAO' },
		ativo: { rotulo: 'Ativo', grupo: 'Projeto', tipo: 'sn', sql: "IF(projeto.ATIVO = 'N', 'N', 'S')" },
		status: { rotulo: 'Status', grupo: 'Projeto', tipo: 'lista', sql: 'projeto.LIG_ID_STATUS', semValor: '(COALESCE(projeto.LIG_ID_STATUS, 0) = 0)' },
		cliente: { rotulo: 'Cliente (nome)', grupo: 'Projeto', tipo: 'texto', sql: filtrosProjeto.NOME.cliente(), semValor: '(COALESCE(projeto.LIG_ID_CLIENTE, 0) = 0)' },
		cidade_cliente: { rotulo: 'Cidade do cliente', grupo: 'Projeto', tipo: 'texto', sql: `(SELECT CONCAT(TRIM(cc.CIDADE), ' ', TRIM(cc.ESTADO)) FROM ${PUB()}.cad_clie cc WHERE cc.CODIGO = projeto.LIG_ID_CLIENTE AND projeto.LIG_ID_CLIENTE > 0)` },
		responsavel: { rotulo: 'Responsável (nome)', grupo: 'Projeto', tipo: 'texto', sql: filtrosProjeto.NOME.responsavel(), semValor: '(COALESCE(projeto.LIG_ID_RESPONSAVEL, 0) = 0)' },
		interessado: {
			rotulo: 'Interessado', grupo: 'Projeto', tipo: 'lista', sql: 'projeto.ID_PROJETO',
			busca: { endpoint: '/colaborador/', titulo: 'Selecionar colaborador' },
			emLista: (valores) => `EXISTS (SELECT 1 FROM ${PUB()}.projeto_interessado i WHERE i.LIG_ID_PROJETO = projeto.ID_PROJETO AND i.LIG_ID_COLABORADOR IN (${valores}))`,
			semValor: `(NOT EXISTS (SELECT 1 FROM ${PUB()}.projeto_interessado i WHERE i.LIG_ID_PROJETO = projeto.ID_PROJETO))`,
		},
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Projeto', tipo: 'data', sql: d('projeto.DATA_CADASTRO') },
		inicio_estimado: { rotulo: 'Início estimado', grupo: 'Prazos', tipo: 'data', sql: d('projeto.DATA_INICIO_ESTIMADO') },
		fim_estimado: { rotulo: 'Fim estimado', grupo: 'Prazos', tipo: 'data', sql: d('projeto.DATA_FIM_ESTIMADO') },
		inicio_real: { rotulo: 'Início real', grupo: 'Prazos', tipo: 'data', sql: d('projeto.DATA_INICIO_REAL') },
		fim_real: { rotulo: 'Fim real', grupo: 'Prazos', tipo: 'data', sql: d('projeto.DATA_FIM_REAL') },
		atrasado: { rotulo: 'Atrasado (fim estimado vencido sem fim real)', grupo: 'Prazos', tipo: 'sn', sql: `IF(${e.atrasado}, 'S', 'N')` },
		dias_atraso: { rotulo: 'Dias de atraso', grupo: 'Prazos', tipo: 'numero', sql: e.dias_atraso },
		custo_estimado: { rotulo: 'Custo estimado (planejamento ou atividades)', grupo: 'Planejamento', tipo: 'numero', unidade: 'R$', sql: e.custo_estimado },
		custo_estourado: { rotulo: 'Pago acima do custo estimado', grupo: 'Planejamento', tipo: 'sn', sql: e.custo_estourado, bloco: 'pagar' },
		pedidos_faturados: { rotulo: 'Pedidos faturados (quantidade)', grupo: 'Orçamentos e pedidos', tipo: 'numero', sql: e.pedidos_faturados, bloco: 'vendas' },
		pedidos_nao_faturados: { rotulo: 'Pedidos a faturar (quantidade)', grupo: 'Orçamentos e pedidos', tipo: 'numero', sql: e.pedidos_nao_faturados, bloco: 'vendas' },
		pedidos_total: { rotulo: 'Total de pedidos (quantidade)', grupo: 'Orçamentos e pedidos', tipo: 'numero', sql: e.pedidos_total, bloco: 'vendas' },
		pedidos_baixa_manual: { rotulo: 'Pedidos com baixa manual (quantidade)', grupo: 'Orçamentos e pedidos', tipo: 'numero', sql: e.pedidos_baixa_manual, bloco: 'vendas' },
		orcamentos_abertos: { rotulo: 'Orçamentos em aberto (quantidade)', grupo: 'Orçamentos e pedidos', tipo: 'numero', sql: e.orcamentos_abertos, bloco: 'vendas' },
		valor_orcamentos_abertos: { rotulo: 'Valor dos orçamentos em aberto', grupo: 'Orçamentos e pedidos', tipo: 'numero', unidade: 'R$', sql: e.valor_orcamentos_abertos, bloco: 'vendas' },
		orcamentos_reprovados: { rotulo: 'Orçamentos reprovados (quantidade)', grupo: 'Orçamentos e pedidos', tipo: 'numero', sql: e.orcamentos_reprovados, bloco: 'vendas' },
		vendas_total: { rotulo: 'Total vendido', grupo: 'Orçamentos e pedidos', tipo: 'numero', unidade: 'R$', sql: e.vendas_total, bloco: 'vendas' },
		vendas_faturadas: { rotulo: 'Vendas faturadas', grupo: 'Orçamentos e pedidos', tipo: 'numero', unidade: 'R$', sql: e.vendas_faturadas, bloco: 'vendas' },
		vendas_nao_faturadas: { rotulo: 'Vendas a faturar', grupo: 'Orçamentos e pedidos', tipo: 'numero', unidade: 'R$', sql: e.vendas_nao_faturadas, bloco: 'vendas' },
		faturado_nf: { rotulo: 'Faturado pelas notas', grupo: 'Orçamentos e pedidos', tipo: 'numero', unidade: 'R$', sql: e.faturado_nf, bloco: 'vendas' },
		a_pagar: { rotulo: 'A pagar (em aberto)', grupo: 'Contas a pagar', tipo: 'numero', unidade: 'R$', sql: e.a_pagar, bloco: 'pagar' },
		pago: { rotulo: 'Pago', grupo: 'Contas a pagar', tipo: 'numero', unidade: 'R$', sql: e.pago, bloco: 'pagar' },
		pagar_vencido: { rotulo: 'A pagar vencido', grupo: 'Contas a pagar', tipo: 'numero', unidade: 'R$', sql: e.pagar_vencido, bloco: 'pagar' },
		a_receber: { rotulo: 'A receber (em aberto)', grupo: 'Contas a receber', tipo: 'numero', unidade: 'R$', sql: e.a_receber, bloco: 'receber' },
		recebido: { rotulo: 'Recebido', grupo: 'Contas a receber', tipo: 'numero', unidade: 'R$', sql: e.recebido, bloco: 'receber' },
		receber_vencido: { rotulo: 'A receber vencido', grupo: 'Contas a receber', tipo: 'numero', unidade: 'R$', sql: e.receber_vencido, bloco: 'receber' },
		saldo: { rotulo: 'Saldo (recebido − pago)', grupo: 'Resultado', tipo: 'numero', unidade: 'R$', sql: e.saldo, bloco: ['pagar', 'receber'] },
		ops_abertas: { rotulo: 'OPs abertas', grupo: 'Produção', tipo: 'numero', sql: e.ops_abertas, bloco: 'ops' },
		ops_atrasadas: { rotulo: 'OPs atrasadas', grupo: 'Produção', tipo: 'numero', sql: e.ops_atrasadas, bloco: 'ops' },
		atividades_vencidas: { rotulo: 'Atividades vencidas', grupo: 'Atividades', tipo: 'numero', sql: e.atividades_vencidas, bloco: 'atividades' },
		// Andamento (etapa 6): os que usam as derivadas de projeto_saude têm `indicador` (a listagem junta as tabelas)
		em_acompanhamento: { rotulo: 'Em acompanhamento (ativo, com tarefas ou fim estimado nos últimos 12 meses)', grupo: 'Andamento', tipo: 'sn', sql: `IF(${s.em_acompanhamento}, 'S', 'N')` },
		saude: { rotulo: 'Saúde', grupo: 'Andamento', tipo: 'lista', valorTexto: true, sql: s.saude, indicador: true },
		fisico: { rotulo: '% físico', grupo: 'Andamento', tipo: 'numero', unidade: '%', sql: s.fisico, indicador: true },
		financeiro: { rotulo: '% financeiro (custo realizado ÷ estimado)', grupo: 'Andamento', tipo: 'numero', unidade: '%', sql: s.financeiro, indicador: true },
		proximo_marco_data: { rotulo: 'Data do próximo marco', grupo: 'Andamento', tipo: 'data', sql: 'sdt.proximo_marco', indicador: true },
		horas_mes: { rotulo: 'Horas apontadas no mês', grupo: 'Andamento', tipo: 'numero', unidade: 'h', sql: s.horas_mes, indicador: true },
		tarefas_vencidas: { rotulo: 'Tarefas vencidas', grupo: 'Andamento', tipo: 'numero', sql: s.tarefas_vencidas, indicador: true },
		marcos_vencidos: { rotulo: 'Marcos vencidos', grupo: 'Andamento', tipo: 'numero', sql: s.marcos_vencidos, indicador: true },
		desvio_base: { rotulo: 'Desvio da linha de base (dias)', grupo: 'Andamento', tipo: 'numero', unidade: 'dias', sql: s.desvio_base, indicador: true },
	};
}

/** Campos do filtro avançado que precisam das derivadas de projeto_saude (para a listagem juntar as tabelas). */
// (lista fixa: campos() monta SQL com o banco da empresa da requisição; o teste confere que bate com os `indicador`)
const CAMPOS_INDICADORES = ['saude', 'fisico', 'financeiro', 'proximo_marco_data', 'horas_mes', 'tarefas_vencidas', 'marcos_vencidos', 'desvio_base'];
/** O filtro avançado (JSON) usa algum campo de andamento? */
function avancadoUsaIndicador(avancado) {
	const texto = typeof avancado === 'string' ? avancado : JSON.stringify(avancado || '');
	return CAMPOS_INDICADORES.some((k) => new RegExp(`"campo"\\s*:\\s*"${k}"`).test(texto));
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Em acompanhamento', definicao: { op: 'E', itens: [{ campo: 'em_acompanhamento', operador: 'sim' }] } },
	{ nome: 'Saúde: atrasados', definicao: { op: 'E', itens: [{ campo: 'em_acompanhamento', operador: 'sim' }, { campo: 'saude', operador: 'em', valor: ['atrasado'] }] } },
	{ nome: 'Saúde: atrasados ou em atenção', definicao: { op: 'E', itens: [{ campo: 'em_acompanhamento', operador: 'sim' }, { campo: 'saude', operador: 'em', valor: ['atrasado', 'atencao'] }] } },
	{ nome: 'Atrasados', definicao: { op: 'E', itens: [{ campo: 'atrasado', operador: 'sim' }] } },
	{ nome: 'Pago acima do custo estimado', definicao: { op: 'E', itens: [{ campo: 'custo_estourado', operador: 'sim' }] }, bloco: 'pagar' },
	{ nome: 'Com pedidos a faturar', definicao: { op: 'E', itens: [{ campo: 'pedidos_nao_faturados', operador: 'maior', valor: 0 }] }, bloco: 'vendas' },
	{ nome: 'Com contas a receber vencidas', definicao: { op: 'E', itens: [{ campo: 'receber_vencido', operador: 'maior', valor: 0 }] }, bloco: 'receber' },
	{ nome: 'Com atividades vencidas', definicao: { op: 'E', itens: [{ campo: 'atividades_vencidas', operador: 'maior', valor: 0 }] }, bloco: 'atividades' },
	{ nome: 'Sem responsável', definicao: { op: 'E', itens: [{ campo: 'responsavel', operador: 'vazio' }] } },
	{ nome: 'Sem interessados', definicao: { op: 'E', itens: [{ campo: 'interessado', operador: 'vazio' }] } },
];

/** Blocos liberados ao usuário: { pagar, receber, vendas, ops, atividades } (true/false). */
async function blocosLiberados(req) {
	const usuario = req && req.userId;
	if (!usuario) return { pagar: false, receber: false, vendas: false, ops: false, atividades: false };
	if (req._blocosProjeto) return req._blocosProjeto;
	const pode = (c) => helper.verificarPermissao(c, usuario);
	const [pagar, receber, orc, ped, ops, atividades] = await Promise.all([pode(BLOCO.pagar), pode(BLOCO.receber), pode('017.03'), pode('019.03'), pode(BLOCO.ops), pode(BLOCO.atividades)]);
	req._blocosProjeto = { pagar: !!pagar, receber: !!receber, vendas: !!(orc || ped), ops: !!ops, atividades: !!atividades };
	return req._blocosProjeto;
}
const blocoLiberado = (liberados, bloco) => !bloco || [].concat(bloco).every((b) => liberados[b]);

/** Coluna/campo que o usuário pode usar: o do bloco só com a permissão da tela de origem. */
async function permitido(req) {
	const liberados = await blocosLiberados(req);
	return (chave, c) => !c || blocoLiberado(liberados, c.bloco);
}

/** Status de projeto para a lista do filtro. */
const opcoesStatus = () => filtrosProjeto.opcoesStatus();

/** GET /projeto/resumo_projetos/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		const liberados = await blocosLiberados(req);
		const opcoes = { status: await opcoesStatus(), saude: saude.SITUACOES };
		res.json({
			campos: catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)),
			atalhos: ATALHOS.filter((a) => blocoLiberado(liberados, a.bloco)).map(({ nome, definicao }) => ({ nome, definicao })),
		});
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do resumo dos projetos:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	colunas, campos, expressoes, BLOCO_DA_EXPRESSAO, ATALHOS, blocosLiberados, blocoLiberado, permitido, catalogo,
	indicadores, INDICADORES, CAMPOS_INDICADORES, avancadoUsaIndicador,
};
