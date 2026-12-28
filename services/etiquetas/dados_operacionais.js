/*
 * Leitura dos documentos das etiquetas de ordem de serviço, recebimento, entrada e apontamento da operação e ordem de
 * produção, no formato de services/etiquetas/expansao.js (uma etiqueta por documento × cópias). Variáveis em
 * services/etiquetas/variaveis_operacionais.js.
 *
 * Cada origem segue a visibilidade da própria tela, e o registro que o usuário não vê não é lido (404):
 *   ordem de serviço: empresas liberadas e PERMISSAO_FILIAL_SETOR (pedido_venda_parametros.visibilidade);
 *   recebimento: empresas liberadas e as regras do contas a receber (vendedor/departamento, origem e baixados);
 *   produção: empresas liberadas e, sem a 400.12, só as ordens do próprio usuário (utils/visibilidade_producao.js).
 */
const filiais = require('../../utils/filiais_usuario');
const visibilidadeProducao = require('../../utils/visibilidade_producao');
const bancoEmpresa = require('../../utils/banco_empresa');
const base = require('./dados');

const { consultar, limpo, numero, quantidade, juntar, cidadeUf, enderecoCompleto, empresa, pessoa, entrega, casasDe, dt, EMPRESA_COLUNAS, clienteColunas } = base;
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const FIN = () => bancoEmpresa.banco('financeiro');
const PROD = () => bancoEmpresa.banco('producao');

const codigo = (n) => (Number(n) > 0 ? String(n) : '');
const hm = (col) => `IF(${col} IS NULL, '', TIME_FORMAT(${col}, '%H:%i'))`;
const texto = (x) => limpo(Buffer.isBuffer(x) ? x.toString('latin1') : x);
const documento = (id, rotulo, r, valores, extra = {}) => ({ id: Number(id), filial: r.FILIAL, rotulo, volumes: 0, itens: [], valores: { ...valores, _filial: r.FILIAL }, ...extra });

// ------------------------------------------------------------------ ordem de serviço
const CAMPOS_ENDERECO = [['ENDERECO', 'ENDERECO'], ['NUMERO', 'NUMERO'], ['COMPLEMENTO', 'COMPL'], ['BAIRRO', 'BAIRRO'], ['CEP', 'CEP'], ['CIDADE', 'CIDADE'], ['ESTADO', 'UF']];
/** Endereço da OS: o gravado nela; senão o de entrega do cliente; senão o principal (EtiquetaOrc.pas). */
const enderecoOs = () => [
	...CAMPOS_ENDERECO.map(([c, a]) => `IF(TRIM(CO.ENDERECO_CLI) <> '', CO.${c}_CLI, IF(TRIM(C.ENDERECO_E) <> '', C.${c}_E, C.${c})) ENT_${a}`),
	"IF(TRIM(CO.ENDERECO_CLI) = '' AND TRIM(C.ENDERECO_E) <> '', C.PAIS_E, C.PAIS) ENT_PAIS",
].join(',\n\t\t\t');

function valoresOs(r) {
	const locacao = Number(r.COD_PROD_OS_LOCACAO) > 0;
	return {
		'os.numero': String(r.CODIGO), 'os.identificacao': limpo(r.ID_INTERNA), 'os.data': r.DATA || '', 'os.hora': r.HORA || '',
		'os.previsao': r.PREVISAO || '', 'os.previsao_hora': r.HORA_PREVISAO === '00:00' ? '' : r.HORA_PREVISAO || '', 'os.observacao_entrega': limpo(r.INFO_ENTREGA),
		'os.aprovacao': r.APROVACAO || '', 'os.aprovacao_hora': r.APROVACAO ? r.HORA_APROV || '' : '', 'os.inicio': r.INICIO || '', 'os.inicio_hora': r.INICIO ? r.HORA_INICIO || '' : '',
		'os.termino': r.TERMINO || '', 'os.termino_hora': r.TERMINO ? r.HORA_TERMINO || '' : '', 'os.contato': limpo(r.CONTATO),
		'os.tipo_codigo': codigo(r.TIPO_OS), 'os.tipo': limpo(r.TIPO_NOME), 'os.local': r.EXT_INT_OS === 'E' ? 'EXTERNA' : 'INTERNA',
		'os.nota_entrada': limpo(r.NF_ENT_OS), 'os.pedido': limpo(r.PEDIDO_OS), 'os.complemento': limpo(r.COMPLEMENTO),
		'os.observacoes': texto(r.OBSERVACOES), 'os.observacoes2': texto(r.OBSERVACOES2), 'os.mensagem_tecnica': texto(r.MENS_TEC),
		'os.garantia': limpo(r.GARANTIA), 'os.validade': limpo(r.VALIDADE), 'os.valor_total': numero(r.TOTAL_GERAL, 2),
		'os.tecnico_codigo': codigo(r.VENDEDOR), 'os.tecnico': limpo(r.V_NOME), 'os.tecnico_apelido': limpo(r.V_APELIDO), 'os.tecnico_endereco': limpo(r.V_ENDERECO),
		'os.tecnico_bairro': limpo(r.V_BAIRRO), 'os.tecnico_cep': limpo(r.V_CEP), 'os.tecnico_cidade_uf': cidadeUf(r.V_CIDADE, r.V_UF),
		'os.tecnico_telefone': limpo(r.V_FONE), 'os.tecnico_celular': limpo(r.V_CELULAR), 'os.tecnico_email': limpo(r.V_EMAIL),
		'equipamento.codigo': codigo(locacao ? r.COD_PROD_OS_LOCACAO : r.COD_PROD_OS), 'equipamento.descricao': limpo(locacao ? r.LOC_DESCRICAO : r.PC_DESCRICAO),
		'equipamento.serie': limpo(locacao ? r.LOC_SERIE : r.PC_SERIE), 'equipamento.patrimonio': limpo(locacao ? r.PATR_PROD_OS : r.PC_PATRIMONIO),
		'equipamento.lote': locacao ? limpo(r.LOC_LOTE) : '', 'equipamento.modelo': limpo(r.MODELO), 'equipamento.voltagem': limpo(r.VOLTAGEM), 'equipamento.cor': limpo(r.COR),
		'equipamento.acessorio': texto(r.ACESSORIO), 'equipamento.observacao_cliente': texto(r.OBSERVACAO_CLIENTE), 'equipamento.observacao_oficina': texto(r.OBSERVACAO_OFICINA),
		'equipamento.defeito': texto(r.DEFEITO), 'equipamento.maquina_codigo': codigo(r.MAQUINA_ID), 'equipamento.maquina': limpo(r.MAQUINA),
		'equipamento.marca_codigo': codigo(r.MARCA_ID), 'equipamento.marca': limpo(r.MARCA),
		...pessoa('cliente', r), 'cliente.email': limpo(r.P_EMAIL),
		...entrega(r, limpo(r.P_NOME)),
		...empresa(r),
	};
}

/** Ordens de serviço (cad_orca de TIPO 3). */
async function ordensServico(req, ids) {
	if (!ids.length) return [];
	const { visibilidade } = require('../../controllers/vendas/pedido_venda_parametros');
	const linhas = await consultar(`SELECT CO.CODIGO, CO.FILIAL, CO.ID_INTERNA, ${dt('CO.DATA_CADASTRO')} DATA, ${hm('CO.HORA_CADASTRO')} HORA, ${dt('CO.PREVISAO_ENTREGA')} PREVISAO,
			${hm('CO.HORA_PREVISAO')} HORA_PREVISAO, CO.INFO_ENTREGA, ${dt('CO.DATA_APROV')} APROVACAO, ${hm('CO.HORA_APROV')} HORA_APROV, ${dt('CO.DATA_INICIO')} INICIO, ${hm('CO.HORA_INICIO')} HORA_INICIO,
			${dt('CO.DATA_TERMINO')} TERMINO, ${hm('CO.HORA_TERMINO')} HORA_TERMINO, CO.CONTATO, CO.TIPO_OS, T.DESCRICAO TIPO_NOME, CO.EXT_INT_OS, CO.NF_ENT_OS, CO.pedido_os PEDIDO_OS,
			CO.COMPLEMENTO, CO.OBSERVACOES, CO.OBSERVACOES2, CO.TOTAL_GERAL, CO.VENDEDOR, CO.NOME_CLIENTE_ENTREGA ENT_NOME, CO.COD_PROD_OS, CO.COD_PROD_OS_LOCACAO, CO.PATR_PROD_OS,
			E.MENS_TEC, E.GARANTIA, E.VALIDADE, V.NOME V_NOME, V.APELIDO V_APELIDO, V.ENDERECO V_ENDERECO, V.BAIRRO V_BAIRRO, V.CEP V_CEP, V.CIDADE V_CIDADE, V.ESTADO V_UF,
			V.TELEFONE V_FONE, V.CELULAR V_CELULAR, V.EMAIL V_EMAIL,
			PL.DESCRICAO LOC_DESCRICAO, LS.SERIE LOC_SERIE, LS.LOTE LOC_LOTE, PC.DESCRICAO PC_DESCRICAO, PC.SERIE PC_SERIE, PC.PATRIMONIO PC_PATRIMONIO, PC.MODELO, PC.VOLTAGEM, PC.COR,
			PC.ACESSORIO, PC.OBSERVACAO_CLIENTE, PC.OBSERVACAO_OFICINA, PC.DEFEITO, PC.MAQUINA_ID, PC.MARCA_ID, MQ.DESCRICAO MAQUINA, MA.DESCRICAO MARCA,
			${clienteColunas('C')}, C.EMAIL P_EMAIL,
			${enderecoOs()},
			${EMPRESA_COLUNAS}
		FROM ${PRI()}.cad_orca CO
		LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = CO.CLIENTE
		LEFT JOIN ${PUB()}.cad_vend V ON V.CODIGO = CO.VENDEDOR
		LEFT JOIN ${PUB()}.tipos_os T ON T.CODIGO = CO.TIPO_OS
		LEFT JOIN ${PUB()}.cad_prod PL ON PL.CODIGO = CO.COD_PROD_OS_LOCACAO AND CO.COD_PROD_OS_LOCACAO > 0
		LEFT JOIN ${PUB()}.lotes_series LS ON LS.CODIGO = CO.COD_LOTE_SERIE_OS_LOCACAO AND CO.COD_LOTE_SERIE_OS_LOCACAO > 0
		LEFT JOIN ${PUB()}.prod_clie PC ON PC.CLIENTE = CO.CLIENTE AND PC.CODIGO = CO.COD_PROD_OS AND CO.COD_PROD_OS > 0
		LEFT JOIN ${PROD()}.maquinas MQ ON MQ.CODIGO = PC.MAQUINA_ID
		LEFT JOIN ${PUB()}.cad_pmar MA ON MA.CODIGO = PC.MARCA_ID
		LEFT JOIN ${PRI()}.empresas E ON E.FILIAL = CO.FILIAL
		WHERE CO.CODIGO IN (:ids) AND CO.TIPO = 3${await visibilidade(req, 'CO')}
		GROUP BY CO.CODIGO
		ORDER BY FIELD(CO.CODIGO, :ids)`, { ids });
	return linhas.map((r) => documento(r.CODIGO, `OS ${r.CODIGO}`, r, valoresOs(r)));
}

// ------------------------------------------------------------------ recebimento
/** Endereço de cobrança do cliente; sem ele (rua em branco), o principal (EtiqReceb.pas). */
const enderecoCobranca = () => CAMPOS_ENDERECO.map(([c, a]) => `IF(TRIM(C.ENDERECO_C) <> '', C.${c}_C, C.${c}) COB_${a}`).join(', ');

function valoresTitulo(r) {
	return {
		'titulo.codigo': String(r.CODIGO), 'titulo.documento': limpo(r.DOCUMENTO), 'titulo.boleto': limpo(r.NUM_BLOQUETO), 'titulo.lancamento': r.LANCAMENTO || '',
		'titulo.vencimento': r.VENCIMENTO_BR || '', 'titulo.competencia': r.COMPETENCIA_BR || '', 'titulo.valor': numero(r.VALOR, 2), 'titulo.tipo': limpo(r.TIPO_NOME),
		'titulo.parcela': limpo(r.PARCELA), 'titulo.historico': texto(r.HISTORICO),
		...pessoa('cliente', r), 'cliente.email': limpo(r.P_EMAIL),
		'cobranca.endereco': limpo(r.COB_ENDERECO), 'cobranca.numero': limpo(r.COB_NUMERO), 'cobranca.complemento': limpo(r.COB_COMPL),
		'cobranca.endereco_completo': enderecoCompleto(r.COB_ENDERECO, r.COB_NUMERO, r.COB_COMPL), 'cobranca.bairro': limpo(r.COB_BAIRRO), 'cobranca.cep': limpo(r.COB_CEP),
		'cobranca.cidade': limpo(r.COB_CIDADE), 'cobranca.uf': limpo(r.COB_UF), 'cobranca.cidade_uf': cidadeUf(r.COB_CIDADE, r.COB_UF),
		...empresa(r),
	};
}

/** Títulos a receber (ct_receb) que o usuário vê na tela de contas a receber. */
async function recebimentos(req, ids) {
	if (!ids.length) return [];
	const receber = require('../../controllers/financeiro/contas_receber');
	const acesso = await receber.acessoRecebimentos(req);
	const linhas = await consultar(`SELECT R.CODIGO, R.FILIAL, R.DOCUMENTO, R.NUM_BLOQUETO, ${dt('R.DATA_LANCAMENTO')} LANCAMENTO, ${dt('R.VENCIMENTO')} VENCIMENTO_BR, ${dt('R.COMPETENCIA')} COMPETENCIA_BR,
			R.VALOR, R.PARCELA, R.HISTORICO, T.NOME TIPO_NOME, ${clienteColunas('C')}, C.EMAIL P_EMAIL, ${enderecoCobranca()}, ${EMPRESA_COLUNAS}
		FROM ${FIN()}.ct_receb R
		LEFT JOIN ${FIN()}.tip_rece T ON T.CODIGO = R.TIPO_RECEBIMENTO
		LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = R.CLIENTE
		LEFT JOIN ${PRI()}.empresas E ON E.FILIAL = R.FILIAL
		WHERE R.CODIGO IN (:ids)${await filiais.condicao(req, 'R.FILIAL')}${receber.condicaoAcesso(acesso, 'R')}
		ORDER BY FIELD(R.CODIGO, :ids)`, { ids });
	return linhas.map((r) => documento(r.CODIGO, `Título ${limpo(r.DOCUMENTO) || r.CODIGO}`, r, valoresTitulo(r), { resumo: juntar([r.P_NOME, r.VENCIMENTO_BR ? `vence em ${r.VENCIMENTO_BR}` : '', `R$ ${numero(r.VALOR, 2)}`], ' · ') }));
}

// ------------------------------------------------------------------ produção
/** Descrição em até `partes` pedaços de `tamanho` letras, sem cortar palavra (a palavra maior que o pedaço é cortada). */
function dividirDescricao(descricao, tamanho = 30, partes = 3) {
	const saida = [];
	let resto = limpo(descricao).replace(/\s+/g, ' ');
	while (resto && saida.length < partes) {
		let corte = resto.length;
		if (corte > tamanho) {
			const espaco = resto.lastIndexOf(' ', tamanho);
			corte = espaco > 0 ? espaco : tamanho;
		}
		saida.push(resto.slice(0, corte).trim());
		resto = resto.slice(corte).trim();
	}
	return Array.from({ length: partes }, (_, i) => saida[i] || '');
}

const ORDEM_COLUNAS = `O.CODIGO O_CODIGO, O.FILIAL, O.QUANTIDADE O_QTDE, O.LOTE O_LOTE, ${dt('O.INICIO')} O_INICIO, ${dt('O.PREVISAO')} O_PREVISAO, ${dt('O.TERMINO')} O_TERMINO,
	O.COD_PRODUCAO, O.LOTE_PRODUCAO, O.SITUACAO O_SITUACAO, O.OBSERVACOES O_OBSERVACOES, O.referencia O_REFERENCIA, ${dt('LP.previsao_inicio')} LP_INICIO, ${dt('LP.previsao_fim')} LP_FIM,
	P.CODIGO PR_CODIGO, P.DESCRICAO, P.DESCR_REDUZ, P.NUM_FABRICANTE, P.NUM_ORIGINAL, P.OUTRO_COD, G.NOME GRUPO, MA.DESCRICAO MARCA, CL.NCM`;
const ORDEM_JUNCOES = () => `LEFT JOIN ${PRI()}.lotes_producao LP ON LP.idlotes_producao = O.LOTE_PRODUCAO AND O.LOTE_PRODUCAO > 0
		LEFT JOIN ${PUB()}.cad_prod P ON P.CODIGO = O.PRODUTO
		LEFT JOIN ${PUB()}.cad_pgru G ON G.CODIGO = P.GRUPO AND P.GRUPO > 0
		LEFT JOIN ${PUB()}.cad_pmar MA ON MA.CODIGO = P.MARCA AND P.MARCA > 0
		LEFT JOIN ${PUB()}.class_fiscal CL ON CL.CODIGO = P.CLASS_FISCAL AND P.CLASS_FISCAL > 0
		LEFT JOIN ${PRI()}.empresas E ON E.FILIAL = O.FILIAL`;

/** O que depende de outras linhas: unidade de fator 1 do produto e o produzido na última operação da ordem. */
async function complementosDaOrdem(linhas) {
	const produtos = [...new Set(linhas.map((r) => Number(r.PR_CODIGO)).filter(Boolean))];
	const ordens = [...new Set(linhas.map((r) => Number(r.O_CODIGO)).filter(Boolean))];
	const [unidades, produzidos] = await Promise.all([
		produtos.length ? consultar(`SELECT U.PRODUTO, U.SIGLA, U.CODIGO_BARRAS FROM ${PUB()}.unid_prod U WHERE U.PRODUTO IN (:produtos) AND U.FATOR_VAL = 1 AND U.FATOR_QTDE = 1 ORDER BY U.PRODUTO, U.ITEM DESC`, { produtos }) : [],
		ordens.length ? consultar(`SELECT a.PRODUCAO, SUM(d.PRODUZIDO) TOTAL FROM ${PROD()}.apontamento a
			JOIN (SELECT PRODUCAO, MAX(PRIORIDADE) ULTIMA FROM ${PROD()}.apontamento WHERE PRODUCAO IN (:ordens) GROUP BY PRODUCAO) m ON m.PRODUCAO = a.PRODUCAO AND m.ULTIMA = a.PRIORIDADE
			JOIN ${PROD()}.apontamento_detalhe d ON d.LIG_ID_OPERACAO = a.COD_BARRAS
			GROUP BY a.PRODUCAO`, { ordens }) : [],
	]);
	return {
		unidade: new Map(unidades.map((u) => [Number(u.PRODUTO), u])), // a de menor ITEM fica por último e vale
		produzido: new Map(produzidos.map((p) => [Number(p.PRODUCAO), Number(p.TOTAL) || 0])),
	};
}

function valoresOrdem(r, { unidade, produzido }) {
	const casas = casasDe(r);
	const u = unidade.get(Number(r.PR_CODIGO)) || {};
	const partes = dividirDescricao(r.DESCRICAO);
	return {
		'ordem.numero': String(r.O_CODIGO), 'ordem.codigo_producao': limpo(r.COD_PRODUCAO), 'ordem.lote_producao': codigo(r.LOTE_PRODUCAO),
		'ordem.lote_previsao_inicio': r.LP_INICIO || '', 'ordem.lote_previsao_fim': r.LP_FIM || '', 'ordem.serie_lote': limpo(r.O_LOTE),
		'ordem.quantidade': quantidade(r.O_QTDE, casas.qtde), 'ordem.quantidade_produzida': quantidade(produzido.get(Number(r.O_CODIGO)) || 0, casas.qtde),
		'ordem.inicio': r.O_INICIO || '', 'ordem.previsao': r.O_PREVISAO || '', 'ordem.termino': r.O_TERMINO || '', 'ordem.situacao': r.O_SITUACAO === 'E' ? 'Encerrada' : 'Aberta',
		'ordem.observacoes': texto(r.O_OBSERVACOES),
		'produto.codigo': codigo(r.PR_CODIGO), 'produto.descricao': limpo(r.DESCRICAO), 'produto.descricao_reduzida': limpo(r.DESCR_REDUZ) || limpo(r.DESCRICAO),
		'produto.descricao_parte1': partes[0], 'produto.descricao_parte2': partes[1], 'produto.descricao_parte3': partes[2],
		'produto.codigo_barras': limpo(r.NUM_FABRICANTE), 'produto.referencia': limpo(r.NUM_ORIGINAL), 'produto.outro_codigo': limpo(r.OUTRO_COD),
		'produto.codigo_barras_unidade': limpo(u.CODIGO_BARRAS), 'produto.unidade': limpo(u.SIGLA), 'produto.grupo': limpo(r.GRUPO), 'produto.marca': limpo(r.MARCA),
		'produto.ncm': limpo(r.NCM), 'produto.referencia_ordem': limpo(r.O_REFERENCIA),
		...empresa(r),
	};
}

/** Ordens de produção (producoes), com o lote de produção delas. */
async function ordensProducao(req, ids) {
	if (!ids.length) return [];
	const linhas = await consultar(`SELECT ${ORDEM_COLUNAS}, ${EMPRESA_COLUNAS}
		FROM ${PROD()}.producoes O ${ORDEM_JUNCOES()}
		WHERE O.CODIGO IN (:ids)${await visibilidadeProducao.condicao(req, 'O', { proprias: true })}
		ORDER BY FIELD(O.CODIGO, :ids)`, { ids });
	const extras = await complementosDaOrdem(linhas);
	return linhas.map((r) => documento(r.O_CODIGO, `OP ${r.O_CODIGO}`, r, valoresOrdem(r, extras), { resumo: juntar([r.DESCRICAO, `quantidade ${quantidade(r.O_QTDE, casasDe(r).qtde)}`], ' · ') }));
}

const ORIGENS_OPERACAO = {
	ENTRADA: {
		tabela: 'apontamento_entrada', chave: 'ID_ENTRADA', nome: 'Entrada',
		colunas: `X.QUANTIDADE X_QTDE, ${dt('X.DATA_ENTRADA')} X_DATA, ${hm('X.HORA_ENTRADA')} X_HORA, X.COD_BARRAS_ENTRADA X_BARRAS`,
		quantidade: (r) => r.X_QTDE,
		valores: (r, casas, fornecedor) => ({
			'entrada.codigo': String(r.X_CODIGO), 'entrada.quantidade': quantidade(r.X_QTDE, casas.qtde), 'entrada.data': r.X_DATA || '', 'entrada.hora': r.X_HORA || '',
			'entrada.fornecedor': fornecedor, 'entrada.codigo_barras': limpo(r.X_BARRAS),
		}),
	},
	APONTAMENTO: {
		tabela: 'apontamento_detalhe', chave: 'ID_APONTAMENTO', nome: 'Apontamento',
		colunas: `${dt('X.DATA_INICIO')} X_DATA, ${hm('X.HORA_INICIO')} X_HORA, ${dt('X.DATA_FIM')} X_FIM, ${hm('X.HORA_FIM')} X_HORA_FIM, X.PRODUZIDO X_QTDE, X.PERDIDO X_PERDIDO,
			${dt('X.DATA_CADASTRO')} X_CADASTRO, X.COD_BARRAS_APONTAMENTO X_BARRAS, X.COD_BARRAS_ENTRADA X_BARRAS_ENTRADA`,
		quantidade: (r) => r.X_QTDE,
		valores: (r, casas, fornecedor) => ({
			'apontamento.codigo': String(r.X_CODIGO), 'apontamento.inicio': r.X_DATA || '', 'apontamento.inicio_hora': r.X_HORA || '', 'apontamento.fim': r.X_FIM || '',
			'apontamento.fim_hora': r.X_HORA_FIM || '', 'apontamento.produzido': quantidade(r.X_QTDE, casas.qtde), 'apontamento.perdido': quantidade(r.X_PERDIDO, casas.qtde),
			'apontamento.cadastro': r.X_CADASTRO || '', 'apontamento.fornecedor': fornecedor, 'apontamento.codigo_barras': limpo(r.X_BARRAS),
			'apontamento.codigo_barras_entrada': limpo(r.X_BARRAS_ENTRADA),
		}),
	},
};

function valoresOperacao(r, casas) {
	return {
		'operacao.producao': String(r.O_CODIGO), 'operacao.codigo': codigo(r.CODIGO_OP), 'operacao.descricao': limpo(r.OP_DESCRICAO), 'operacao.situacao': limpo(r.OP_SITUACAO),
		'operacao.codigo_barras': limpo(r.OP_BARRAS), 'operacao.prioridade': codigo(r.PRIORIDADE), 'operacao.tempo_previsto': r.TEMPO_PREVISTO || '', 'operacao.tempo_realizado': r.TEMPO_REALIZADO || '',
		'operacao.produzido': quantidade(r.OP_PRODUZIDO || 0, casas.qtde), 'operacao.perdido': quantidade(r.OP_PERDIDO || 0, casas.qtde),
		'operacao.recurso': limpo(r.RECURSO), 'operacao.celula': limpo(r.CELULA),
	};
}

/** Entradas (apontamento_entrada) ou apontamentos (apontamento_detalhe) das operações, com a operação, a ordem e o produto. */
async function registrosDaOperacao(req, origem, ids) {
	if (!ids.length) return [];
	const o = ORIGENS_OPERACAO[origem];
	// O vínculo com a operação é o código de barras dela (LIG_ID_OPERACAO), que pode se repetir em apontamento: vale o primeiro
	const linhas = await consultar(`SELECT X.${o.chave} X_CODIGO, X.COD_FORNECEDOR, F.RAZAO_SOCIAL FORNECEDOR, ${o.colunas},
			OP.CODIGO_OP, OP.DESCRICAO OP_DESCRICAO, A.SITUACAO OP_SITUACAO, A.COD_BARRAS OP_BARRAS, A.PRIORIDADE, ${hm('A.TEMPO_PREV')} TEMPO_PREVISTO, ${hm('A.TEMPO_GASTO')} TEMPO_REALIZADO,
			RC.NOME RECURSO, CT.NOME CELULA,
			(SELECT SUM(d.PRODUZIDO) FROM ${PROD()}.apontamento_detalhe d WHERE d.LIG_ID_OPERACAO = A.COD_BARRAS) OP_PRODUZIDO,
			(SELECT SUM(d.PERDIDO) FROM ${PROD()}.apontamento_detalhe d WHERE d.LIG_ID_OPERACAO = A.COD_BARRAS) OP_PERDIDO,
			${ORDEM_COLUNAS}, ${EMPRESA_COLUNAS}
		FROM ${PROD()}.${o.tabela} X
		JOIN ${PROD()}.apontamento A ON A.ID_REGISTRO = (SELECT MIN(a1.ID_REGISTRO) FROM ${PROD()}.apontamento a1 WHERE a1.COD_BARRAS = X.LIG_ID_OPERACAO)
		JOIN ${PROD()}.producoes O ON O.CODIGO = A.PRODUCAO
		LEFT JOIN ${PROD()}.operacao_producao OP ON OP.ID = A.OPERACAO_PRODUCAO_ID
		LEFT JOIN ${PROD()}.recursos RC ON RC.CODIGO = OP.COD_RECURSO
		LEFT JOIN ${PROD()}.celulas_trab CT ON CT.CODIGO = OP.COD_CELULA_TER
		LEFT JOIN ${PUB()}.cad_forn F ON F.CODIGO = X.COD_FORNECEDOR AND X.COD_FORNECEDOR > 0
		${ORDEM_JUNCOES()}
		WHERE X.${o.chave} IN (:ids)${await visibilidadeProducao.condicao(req, 'O', { proprias: true })}
		ORDER BY FIELD(X.${o.chave}, :ids)`, { ids });
	const extras = await complementosDaOrdem(linhas);
	return linhas.map((r) => {
		const casas = casasDe(r);
		const fornecedor = Number(r.COD_FORNECEDOR) > 0 ? juntar([r.COD_FORNECEDOR, r.FORNECEDOR], ' / ') : '';
		return documento(r.X_CODIGO, `${o.nome} ${r.X_CODIGO}`, r, { ...o.valores(r, casas, fornecedor), ...valoresOperacao(r, casas), ...valoresOrdem(r, extras) },
			{ resumo: juntar([`OP ${r.O_CODIGO}`, r.OP_DESCRICAO, `${r.X_DATA || ''} ${r.X_HORA || ''}`, `quantidade ${quantidade(o.quantidade(r), casas.qtde)}`], ' · ') });
	});
}

const CARREGAR = {
	ORDEM_SERVICO: ordensServico, RECEBIMENTO: recebimentos, ORDEM_PRODUCAO: ordensProducao,
	ENTRADA: (req, ids) => registrosDaOperacao(req, 'ENTRADA', ids), APONTAMENTO: (req, ids) => registrosDaOperacao(req, 'APONTAMENTO', ids),
};

module.exports = { CARREGAR, valoresOs, valoresTitulo, valoresOrdem, valoresOperacao, dividirDescricao };
