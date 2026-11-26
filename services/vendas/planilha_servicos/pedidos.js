const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const issqn = require('../../fiscal/tributacao/regras/issqn');
const regras = require('./regras');
const consulta = require('./consulta');
const { PEDIDO, UF_CODIGO } = require('./tabelas');

/*
 * Pedidos da planilha (GerarPedidos, gravarCadOrca, "Recalcular tributos" e "Formar lote" do desktop), cada ação numa
 * transação só. Um pedido (cad_orca, ordem de serviço aprovada) por número de pedido da planilha, com um serviço
 * (ser_orca) por item, o vendedor (vend_orca) e uma parcela (par_orca).
 *
 * A regra de ISSQN é a do serviço de tributação da API (services/fiscal/tributacao/regras/issqn), a mesma do pedido da
 * web: nas planilhas recentes da rstelecom ela escolheu a mesma regra que o desktop em todos os itens.
 *
 * Diferenças do desktop (erros corrigidos):
 * - Transação: no desktop um erro no meio deixava pedidos gerados e a planilha ainda "aberta" (gerar de novo duplicava).
 * - Base do ISS do pedido = soma das bases dos itens, e a parcela = total geral (ver regras.calcularPedido).
 * - Recalcular não mexe em pedido já faturado; formar lote só leva os pedidos aprovados fora de lote.
 */

/** Dados fixos de quem emite e de quem recebe, e a alíquota do INSS (parâmetros). */
async function contextoFiscal(planilha, tr) {
	const [empresa] = await b.consultar(`SELECT FILIAL filial, ESTADO uf, REGIME_TRIBUT regime, REGIME_TRIBUT_SERVICO regime_servico, ATIV_EMPR atividade, SUFRAMA suframa
		FROM ${b.PRI()}.empresas WHERE FILIAL = :e`, { e: planilha.empresa }, tr);
	if (!empresa) throw new ErroBaixa(422, `Empresa ${planilha.empresa} não encontrada.`);
	const [cliente] = await b.consultar(`SELECT CODIGO codigo, ESTADO uf, CONTRIB contribuinte, ATIV_EMPR atividade, SUFRAMA suframa,
			CEP_E, ENDERECO_E, NUMERO_E, COMPLEMENTO_E, BAIRRO_E, CIDADE_E, ESTADO_E, COD_CIDADE_IBGE_ENT,
			CEP, ENDERECO, NUMERO, COMPLEMENTO, BAIRRO, CIDADE, ESTADO, COD_CIDADE_IBGE
		FROM ${b.PUB()}.cad_clie WHERE CODIGO = :c`, { c: planilha.cliente }, tr);
	if (!cliente) throw new ErroBaixa(422, `Cliente ${planilha.cliente} não encontrado.`);
	const [par] = await b.consultar(`SELECT INSS inss FROM ${b.PRI()}.parametros LIMIT 1`, {}, tr);
	return {
		empresa, cliente, aliquotaInss: Number(par && par.inss) || 0,
		ctx: {
			empresaId: planilha.empresa, consumidorFinal: 'N', transacao: { tipo: 'V' },
			empresa: { uf: empresa.uf, regime: empresa.regime, regimeServico: empresa.regime_servico, suframa: empresa.suframa, atividade: empresa.atividade },
			destino: { uf: cliente.uf, contribuinte: cliente.contribuinte, suframa: cliente.suframa, atividade: cliente.atividade },
		},
	};
}

/** Endereço do pedido: o de entrega do cliente, se houver, senão o principal; IBGE pelo cadastro de municípios quando falta. */
async function enderecoDoCliente(c, tr) {
	const entrega = String(c.ENDERECO_E || '').trim() !== '';
	const e = entrega
		? { cep: c.CEP_E, endereco: c.ENDERECO_E, numero: c.NUMERO_E, complemento: c.COMPLEMENTO_E, bairro: c.BAIRRO_E, cidade: c.CIDADE_E, uf: c.ESTADO_E, ibge: c.COD_CIDADE_IBGE_ENT }
		: { cep: c.CEP, endereco: c.ENDERECO, numero: c.NUMERO, complemento: c.COMPLEMENTO, bairro: c.BAIRRO, cidade: c.CIDADE, uf: c.ESTADO, ibge: c.COD_CIDADE_IBGE };
	let ibge = Number(e.ibge) || 0;
	if (!ibge && e.cidade && UF_CODIGO[String(e.uf || '').toUpperCase()]) {
		const [m] = await b.consultar(`SELECT CODIGO_IBGE ibge FROM ${b.PUB()}.municipios WHERE UF = :uf AND NOME = :n ORDER BY ID LIMIT 1`,
			{ uf: String(UF_CODIGO[String(e.uf).toUpperCase()]), n: String(e.cidade).trim() }, tr);
		ibge = m ? Number(m.ibge) || 0 : 0;
	}
	const s = (v) => String(v || '');
	return { cep: s(e.cep), endereco: s(e.endereco), numero: s(e.numero), complemento: s(e.complemento), bairro: s(e.bairro), cidade: s(e.cidade), uf: s(e.uf), ibge };
}

/** Projeto do pedido: o da planilha ou, sem ele, o projeto ligado à cidade (projeto_cidades), como o desktop. */
async function projetoDaCidade(cidade, tr) {
	if (!cidade) return 0;
	const [r] = await b.consultar(`SELECT a.ID_PROJETO p FROM ${b.PUB()}.projeto_cidades a JOIN ${b.PUB()}.municipios m ON m.CODIGO_IBGE = a.CODIGO_IBGE
		WHERE m.NOME LIKE :n ORDER BY a.ID_PROJETO LIMIT 1`, { n: `%${cidade}%` }, tr).catch(() => []);
	return r ? Number(r.p) || 0 : 0;
}

/** Itens da planilha agrupados por pedido (ordem do desktop: pedido, item). */
async function grupos(planilhaId, tr) {
	const itens = await b.consultar(`SELECT ID id, PEDIDO pedido, ITEM_PEDIDO item, CIDADE cidade, VALOR valor, ID_SERVICO_SAX servico, COD_CIDADE_IBGE ibge,
			CENTRO_CUSTO_ID centro, PROJETO_ID projeto, ID_PEDIDO pedido_sax
		FROM ${b.PRI()}.importacao_planilha_servicos_itens WHERE ID_PLANILHA = :id ORDER BY PEDIDO, ITEM_PEDIDO, SEQ FOR UPDATE`, { id: planilhaId }, tr);
	const mapa = new Map();
	for (const i of itens) {
		if (!mapa.has(i.pedido)) mapa.set(i.pedido, []);
		mapa.get(i.pedido).push(i);
	}
	return [...mapa.entries()].map(([pedido, lista]) => ({ pedido, itens: lista }));
}

/** Regra de ISS e % da cidade para cada item, e o cálculo do pedido. */
async function calcular(grupo, fiscal, planilha, tr) {
	const itens = [];
	for (const i of grupo.itens) {
		const regra = await issqn.buscar(fiscal.ctx, { servico: Number(i.servico), municipioIbge: Number(i.ibge) }, { transaction: tr });
		const perc = await issqn.percentualServico(planilha.cliente, Number(i.ibge), { transaction: tr });
		itens.push({ id: Number(i.id), valor: Number(i.valor), servico: Number(i.servico), itemPedido: i.item, percServico: perc.percentualServico, percMaterial: perc.percentualMaterial, regra });
	}
	return regras.calcularPedido(itens, fiscal.aliquotaInss);
}

/** Grava os serviços do pedido, os tributos nos itens da planilha e os totais no cad_orca. */
async function gravarTributos(codigo, grupo, calc, tr) {
	let seq = 0;
	for (const s of calc.servicos) {
		seq += 1;
		await b.inserir(`INSERT INTO ${b.PRI()}.ser_orca (ORCAMENTO, SEQUENCIA, SERVICO, QUANTIDADE, QTDE_MOV, QTDE_FATURADA, RETER_ISSQN, UNITARIO, COMPLEMENTO, REGRA_ISSQN, ALIQ_ISSQN)
			VALUES (:codigo, :seq, :servico, 1, 1, 0, :reter, :unitario, :complemento, :regra, :aliquota)`, { codigo, seq, ...s }, tr);
	}
	for (const a of calc.atualizacoes) {
		await b.executar(`UPDATE ${b.PRI()}.importacao_planilha_servicos_itens SET ID_PEDIDO = :codigo, ID_REGRA_ISS = :regra, ALIQ_INSS = :aliquotaInss,
			ALIQ_ISSQN = :aliquotaIss, BASE_ISSQN = :base, CODIGO_SERVICO_MUNICIPIO = :codigoServicoMunicipio, CODIGO_BENEFICIO_MUNICIPIO = :codigoBeneficioMunicipio
			WHERE ID = :id`, { codigo, ...a }, tr);
	}
	const t = calc.totais;
	await b.executar(`UPDATE ${b.PRI()}.cad_orca SET SUBTR_INSS = 'S', CAMPO_EXTRA_1 = :cidade, CAMPO_EXTRA_2 = :extra2, TOTAL_GERAL = :totalGeral,
		BASE_ISSQN = :base, ISSQN_RETIDO = :issRetido, ISSQN = :iss, INSS = :inss
		${calc.codigoServicoMunicipio ? ', CODIGO_SERVICO_MUNICIPIO = :csm' : ''} WHERE CODIGO = :codigo`,
	{ cidade: String(grupo.itens[0].cidade || '').trim(), extra2: calc.campoExtra2, ...t, csm: calc.codigoServicoMunicipio, codigo }, tr);
}

/** Pedido (cad_orca) de um número de pedido da planilha, com os valores do gravarCadOrca do desktop. */
async function inserirPedido(grupo, planilha, endereco, usuario, tr) {
	const primeiro = grupo.itens[0];
	const total = regras.numero(grupo.itens.reduce((s, i) => s + Number(i.valor), 0).toFixed(2));
	const projeto = Number(primeiro.projeto) || (await projetoDaCidade(String(primeiro.cidade || '').trim(), tr));
	const { data, hora } = b.agora();
	return b.inserir(`INSERT INTO ${b.PRI()}.cad_orca (STATUS, COD_SITE, COD_EXTERNO, FILIAL, ID_INTERNA, DEPART, ID_PROJETO, CLIENTE, ENDERECO_CLI, NUMERO_CLI,
			COMPLEMENTO_CLI, BAIRRO_CLI, CIDADE_CLI, ESTADO_CLI, CEP_CLI, TOTAL_PRODUTOS, TOTAL_SERVICOS, TOTAL_GERAL, TRIBUTOS, BASE_ISSQN, ISSQN, ISSQN_RETIDO,
			SUBTR_ISSQN, INSS, SUBTR_INSS, IRRF, SUBTR_IRRF, DATA_CADASTRO, HORA_CADASTRO, DATA_PEDIDO, OBSERVACOES, OBSERVACOES2, SITUACAO, VENDEDOR,
			CODIGO_IBGE_CLI, QTDE_PARCELAS, DIAS_PRIMEIRA, INTERVALO_PARCELAS, DIA_INTERVALO, ORDEM_FATUR, LOTE_PED, TIPO, EXT_INT_OS, LIG_ID_USUARIO, CAMPO_EXTRA_1)
		VALUES (0, :contrato, :pedido, :filial, '', :depart, :projeto, :cliente, :endereco, :numero, :complemento, :bairro, :cidadeCli, :uf, :cep, 0, :total, :total, 'S',
			0, 0, 0, 'N', 0, 'S', 0, 'N', :data, :hora, :data, :obs, :obs2, :situacao, :usuario, :ibge, 1, 0, 0, 'I', 0, 0, :tipo, :extInt, :usuario, :cidade)`, {
		// COD_SITE e COD_EXTERNO são numéricos: contrato com letras fica só nas observações (no desktop o pedido não gravava)
		contrato: /^\d+$/.test(String(planilha.contrato || '')) ? String(planilha.contrato) : '0', pedido: grupo.pedido, filial: planilha.empresa, depart: Number(primeiro.centro) || 0, projeto, cliente: planilha.cliente,
		endereco: endereco.endereco, numero: endereco.numero, complemento: endereco.complemento, bairro: endereco.bairro, cidadeCli: endereco.cidade, uf: endereco.uf,
		cep: endereco.cep, total, data, hora, obs: `Contrato: ${planilha.contrato || ''}, Pedido: ${grupo.pedido}, Cidade: ${primeiro.cidade}`,
		obs2: `Importação Planilha de Serviços cód: ${planilha.id}`, situacao: PEDIDO.situacao, usuario: usuario.codigo, ibge: endereco.ibge,
		tipo: PEDIDO.tipo, extInt: PEDIDO.extIntOs, cidade: primeiro.cidade,
	}, tr);
}

async function travarEConferir(acao, id, ctx, tr) {
	const est = await consulta.estado(id, ctx, tr, true);
	const motivos = regras.bloqueios(acao, est.estado);
	if (motivos.length) throw new ErroBaixa(409, `Não é possível ${({ gerar: 'gerar os pedidos', recalcular: 'recalcular os tributos', lote: 'formar o lote' })[acao]}: ${motivos.join('; ')}.`);
	return est;
}

/** Gera os pedidos da planilha aberta. Devolve os pedidos gerados [{ codigo, pedido, total }]. */
async function gerar(id, usuario, ctx, { transaction = null } = {}) {
	return b.emTransacao(transaction, async (tr) => {
		const { planilha } = await travarEConferir('gerar', id, ctx, tr);
		const fiscal = await contextoFiscal(planilha, tr);
		const endereco = await enderecoDoCliente(fiscal.cliente, tr);
		const gerados = [];
		for (const g of await grupos(planilha.id, tr)) {
			const codigo = await inserirPedido(g, planilha, endereco, usuario, tr);
			const calc = await calcular(g, fiscal, planilha, tr);
			await gravarTributos(codigo, g, calc, tr);
			await b.inserir(`INSERT INTO ${b.PRI()}.vend_orca (ORCAMENTO, VENDEDOR, SEQ) VALUES (:codigo, :usuario, 1)`, { codigo, usuario: usuario.codigo }, tr);
			await b.inserir(`INSERT INTO ${b.PRI()}.par_orca (ORCAMENTO, PARCELA, VALOR, VENCIMENTO, TIPO_RECEB) VALUES (:codigo, 1, :valor, :vencimento, :tipo)`,
				{ codigo, valor: calc.totais.parcela, vencimento: planilha.vencimento, tipo: planilha.tipo_recebimento }, tr);
			gerados.push({ codigo, pedido: g.pedido, total: calc.totais.totalGeral });
		}
		if (!gerados.length) throw new ErroBaixa(422, 'A planilha não tem itens para gerar pedidos.');
		await b.executar(`UPDATE ${b.PRI()}.importacao_planilha_servicos SET GEROU_PEDIDO = 'P' WHERE ID_PLANILHA = :id`, { id: planilha.id }, tr);
		return { planilha, pedidos: gerados };
	});
}

/** Recalcula os tributos dos pedidos ainda não faturados (serviços, itens, totais e parcela). */
async function recalcular(id, usuario, ctx, { transaction = null } = {}) {
	return b.emTransacao(transaction, async (tr) => {
		const { planilha } = await travarEConferir('recalcular', id, ctx, tr);
		const fiscal = await contextoFiscal(planilha, tr);
		const recalculados = [];
		for (const g of await grupos(planilha.id, tr)) {
			const codigo = Number(g.itens[0].pedido_sax) || 0;
			if (!codigo) continue;
			const calc = await calcular(g, fiscal, planilha, tr);
			await b.executar(`DELETE FROM ${b.PRI()}.ser_orca WHERE ORCAMENTO = :codigo`, { codigo }, tr);
			await gravarTributos(codigo, g, calc, tr);
			await b.executar(`UPDATE ${b.PRI()}.par_orca SET VALOR = :valor, VENCIMENTO = :vencimento, TIPO_RECEB = :tipo WHERE ORCAMENTO = :codigo`,
				{ codigo, valor: calc.totais.parcela, vencimento: planilha.vencimento, tipo: planilha.tipo_recebimento }, tr);
			recalculados.push({ codigo, pedido: g.pedido, total: calc.totais.totalGeral });
		}
		return { planilha, pedidos: recalculados };
	});
}

/** Forma o lote de faturamento (lotes_ped, fechado) com os pedidos aprovados fora de lote. */
async function formarLote(id, usuario, ctx, { transaction = null } = {}) {
	return b.emTransacao(transaction, async (tr) => {
		const { planilha, pedidos } = await travarEConferir('lote', id, ctx, tr);
		const livres = pedidos.filter((p) => !regras.faturado(p) && !(p.lote > 0)).map((p) => p.codigo);
		const lote = await b.inserir(`INSERT INTO ${b.PRI()}.lotes_ped (DESCRICAO, CADASTRO, ENTREGADOR, MARCA_VEIC, MODELO_VEIC, TIPO_VEIC, PLACA_VEIC, SITUACAO,
				MOTORISTA, RESPONSAVEL, FILTRO_VENDEDOR, FILTRO_SETOR, FILTRO_REGIAO, FILTRO_SUBREGIAO, FILTRO_ORCAPED)
			VALUES (:descricao, CURRENT_DATE, 0, '', '', '', '', :situacao, 0, :usuario, 0, 0, 0, 0, 'P')`,
		{ descricao: `Importação Planilha de Serviços cód: ${planilha.id}`, situacao: PEDIDO.loteSituacao, usuario: usuario.codigo }, tr);
		await b.executar(`UPDATE ${b.PRI()}.cad_orca SET LOTE_PED = :lote WHERE CODIGO IN (:p) AND SITUACAO = :sit AND IFNULL(LOTE_PED, 0) = 0`,
			{ lote, p: livres, sit: PEDIDO.situacao }, tr);
		await b.executar(`UPDATE ${b.PRI()}.importacao_planilha_servicos SET ID_LOTE_PED = :lote WHERE ID_PLANILHA = :id`, { lote, id: planilha.id }, tr);
		return { planilha, lote, pedidos: livres };
	});
}

module.exports = { gerar, recalcular, formarLote };
