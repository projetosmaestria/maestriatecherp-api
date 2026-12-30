/*
 * Leitura dos documentos das etiquetas (pedido, faturamento, caixa da separação, endereço do estoque, clientes, produtos, grades, séries/lotes e veículos das malas diretas) com os valores das variáveis já
 * formatados (services/etiquetas/variaveis.js). Só as empresas (filiais) liberadas ao usuário: o documento de outra
 * empresa não é lido (o controller responde 404, como um registro que não existe).
 *
 * Datas vêm formatadas do SQL (dd/mm/aaaa, sem depender do fuso da conexão); quantidades e preços com as casas da empresa
 * do documento (DECIMAL_PROD_QTDE_VENDAS / DECIMAL_PROD_UNIT_VENDAS, como em EtiqPedidos.pas). Custos só com a
 * permissão 009.11 (sem ela o campo sai vazio e a geração avisa).
 */
const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const variaveis = require('./variaveis');

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });

// ------------------------------------------------------------------ formatação (pura, testada sem banco)
/** Texto do cadastro sem os valores de preenchimento do desktop ("(  )    -", "00000-000", só símbolos). */
function limpo(v) {
	if (v === null || v === undefined) return '';
	const t = String(v).trim();
	return /[1-9a-zà-ú]/i.test(t) ? t : '';
}
function numero(v, casas = 2) {
	const n = Number(v);
	if (!Number.isFinite(n)) return '';
	return n.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
}
/** Quantidade: com as casas da empresa, sem zeros à direita depois da vírgula quando o número é inteiro. */
function quantidade(v, casas = 2) {
	const n = Number(v);
	if (!Number.isFinite(n)) return '';
	return Number.isInteger(n) ? n.toLocaleString('pt-BR') : numero(n, casas);
}
const juntar = (partes, sep) => partes.map(limpo).filter(Boolean).join(sep);
const cidadeUf = (cidade, uf) => juntar([cidade, uf], ' - ');
const enderecoCompleto = (rua, num, compl) => {
	const base = juntar([rua, num], ', ');
	return limpo(compl) ? `${base} - ${limpo(compl)}` : base;
};
const chaveFormatada = (chave) => String(chave || '').replace(/\D/g, '').replace(/(\d{4})(?=\d)/g, '$1 ');
const numeroNota = (n) => String(Number(n) || 0).padStart(9, '0').replace(/(\d{3})(\d{3})(\d{3})/, '$1.$2.$3');
const FRETE = { C: 'Por conta do emitente (CIF)', F: 'Por conta do destinatário (FOB)', T: 'Por conta de terceiros', R: 'Próprio, por conta do remetente', D: 'Próprio, por conta do destinatário', S: 'Sem frete' };
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** Variáveis "geral.*" da geração. */
function geral(agora = new Date(), usuario = '') {
	const p = (n) => String(n).padStart(2, '0');
	return {
		'geral.data': `${p(agora.getDate())}/${p(agora.getMonth() + 1)}/${agora.getFullYear()}`,
		'geral.data_extenso': `${agora.getDate()} de ${MESES[agora.getMonth()]} de ${agora.getFullYear()}`,
		'geral.hora': `${p(agora.getHours())}:${p(agora.getMinutes())}`,
		'geral.usuario': usuario || '',
	};
}

/** Textos digitados na geração (F0–F2 do desktop), até 200 caracteres cada. */
function extras(entrada = {}) {
	const e = entrada || {};
	return {
		'extra.texto1': String(e.texto1 ?? '').slice(0, 200),
		'extra.texto2': String(e.texto2 ?? '').slice(0, 200),
		'extra.texto3': String(e.texto3 ?? '').slice(0, 200),
	};
}

function empresa(r) {
	return {
		'empresa.razao_social': limpo(r.E_RAZAO), 'empresa.fantasia': limpo(r.E_FANTASIA) || limpo(r.E_RAZAO), 'empresa.cnpj': limpo(r.E_CNPJ),
		'empresa.ie': limpo(r.E_IE), 'empresa.endereco': juntar([r.E_ENDERECO, r.E_NUMERO], ', '), 'empresa.bairro': limpo(r.E_BAIRRO),
		'empresa.cep': limpo(r.E_CEP), 'empresa.cidade': limpo(r.E_CIDADE), 'empresa.uf': limpo(r.E_UF), 'empresa.cidade_uf': cidadeUf(r.E_CIDADE, r.E_UF),
		'empresa.telefone': limpo(r.E_FONE), 'empresa.email': limpo(r.E_EMAIL),
	};
}

/** Pessoa (cliente/destinatário) a partir das colunas com o prefixo P_. */
function pessoa(grupo, r) {
	return {
		[`${grupo}.codigo`]: r.P_CODIGO ? String(r.P_CODIGO) : '', [`${grupo}.nome`]: limpo(r.P_NOME), [`${grupo}.apelido`]: limpo(r.P_APELIDO),
		[`${grupo}.documento`]: limpo(r.P_DOC), [`${grupo}.ie_rg`]: limpo(r.P_IE), [`${grupo}.endereco`]: limpo(r.P_ENDERECO),
		[`${grupo}.numero`]: limpo(r.P_NUMERO), [`${grupo}.complemento`]: limpo(r.P_COMPL), [`${grupo}.endereco_completo`]: enderecoCompleto(r.P_ENDERECO, r.P_NUMERO, r.P_COMPL),
		[`${grupo}.bairro`]: limpo(r.P_BAIRRO), [`${grupo}.cep`]: limpo(r.P_CEP), [`${grupo}.cidade`]: limpo(r.P_CIDADE), [`${grupo}.uf`]: limpo(r.P_UF),
		[`${grupo}.cidade_uf`]: cidadeUf(r.P_CIDADE, r.P_UF), [`${grupo}.pais`]: pais(r.P_PAIS), [`${grupo}.telefone`]: limpo(r.P_FONE),
		[`${grupo}.telefone_residencial`]: limpo(r.P_FONE_RES), [`${grupo}.celular`]: limpo(r.P_CELULAR),
	};
}
// O desktop grava o código do país (1058 = Brasil) ou o nome
const pais = (v) => (String(v || '').trim() === '1058' ? 'Brasil' : limpo(v));

/** Endereço de entrega a partir das colunas com o prefixo ENT_ (já escolhidas no SQL). */
function entrega(r, nomePadrao) {
	return {
		'entrega.nome': limpo(r.ENT_NOME) || nomePadrao || '', 'entrega.endereco': limpo(r.ENT_ENDERECO), 'entrega.numero': limpo(r.ENT_NUMERO),
		'entrega.complemento': limpo(r.ENT_COMPL), 'entrega.endereco_completo': enderecoCompleto(r.ENT_ENDERECO, r.ENT_NUMERO, r.ENT_COMPL),
		'entrega.bairro': limpo(r.ENT_BAIRRO), 'entrega.cep': limpo(r.ENT_CEP), 'entrega.cidade': limpo(r.ENT_CIDADE), 'entrega.uf': limpo(r.ENT_UF),
		'entrega.cidade_uf': cidadeUf(r.ENT_CIDADE, r.ENT_UF), 'entrega.pais': pais(r.ENT_PAIS),
	};
}

const casasDe = (r) => ({
	qtde: Number.isInteger(Number(r.E_DEC_QTDE)) && r.E_DEC_QTDE !== null ? Number(r.E_DEC_QTDE) : 2,
	unit: Number.isInteger(Number(r.E_DEC_UNIT)) && r.E_DEC_UNIT !== null ? Number(r.E_DEC_UNIT) : 2,
});

// ------------------------------------------------------------------ SQL
const dt = (col) => `IF(${col} IS NULL OR ${col} < '1900-01-02', '', DATE_FORMAT(${col}, '%d/%m/%Y'))`;
// CEP de entrega "vazio" no desktop (EtiqPedidos.pas): '', '00000-000' ou só a máscara
const cepEntrega = (a) => `(TRIM(${a}.CEP_E) NOT IN ('', '00000-000', '-') AND ${a}.CEP_E REGEXP '[1-9]')`;
const EMPRESA_COLUNAS = `E.RAZAO_SOCIAL E_RAZAO, E.NOME_FANTASIA E_FANTASIA, E.CNPJ E_CNPJ, E.INSCRICAO E_IE, E.ENDERECO E_ENDERECO, E.NUMERO E_NUMERO,
	E.BAIRRO E_BAIRRO, E.CEP E_CEP, E.CIDADE E_CIDADE, E.ESTADO E_UF, E.TELEFONE E_FONE, E.EMAIL E_EMAIL,
	COALESCE(E.DECIMAL_PROD_QTDE_VENDAS, E.DECIMAL_PROD_QTDE) E_DEC_QTDE, COALESCE(E.DECIMAL_PROD_UNIT_VENDAS, E.DECIMAL_PROD_UNIT) E_DEC_UNIT`;
const clienteColunas = (a) => `${a}.CODIGO P_CODIGO, ${a}.NOME P_NOME, ${a}.APELIDO P_APELIDO, ${a}.CPF P_DOC, ${a}.RG P_IE, ${a}.ENDERECO P_ENDERECO,
	${a}.NUMERO P_NUMERO, ${a}.COMPLEMENTO P_COMPL, ${a}.BAIRRO P_BAIRRO, ${a}.CEP P_CEP, ${a}.CIDADE P_CIDADE, ${a}.ESTADO P_UF, ${a}.PAIS P_PAIS,
	${a}.TELEFONE_COM P_FONE, ${a}.TELEFONE_RES P_FONE_RES, ${a}.CELULAR P_CELULAR`;
const entregaCliente = (a) => ['ENDERECO', 'NUMERO', 'COMPLEMENTO', 'BAIRRO', 'CEP', 'CIDADE', 'ESTADO', 'PAIS']
	.map((c) => `IF(${cepEntrega(a)}, ${a}.${c}_E, ${a}.${c}) ENT_${{ ENDERECO: 'ENDERECO', NUMERO: 'NUMERO', COMPLEMENTO: 'COMPL', BAIRRO: 'BAIRRO', CEP: 'CEP', CIDADE: 'CIDADE', ESTADO: 'UF', PAIS: 'PAIS' }[c]}`).join(',\n\t');

/** Pedidos (cad_orca) das empresas liberadas, com cliente, entrega, vendedor, transportadora e empresa. */
async function lerPedidos(req, ids, usadas) {
	if (!ids.length) return [];
	const rastreio = usadas.has('pedido.rastreio')
		? `, (SELECT r.COD_RASTREIO FROM ${PRI()}.codigo_rastreamento r WHERE r.COD_ORCAMENTO = CO.CODIGO AND r.COD_RASTREIO <> '' ORDER BY r.CODIGO DESC LIMIT 1) RASTREIO`
		: '';
	return consultar(`SELECT CO.CODIGO, CO.FILIAL, CO.COD_EXTERNO, CO.ID_INTERNA, CO.NUMERO_CLI, CO.SITUACAO, CO.QUANTIDADE VOLUMES, CO.PESO_BRUTO, CO.PESO_LIQUIDO,
			CO.TOTAL_GERAL, CO.CONTATO, CO.INFO_ENTREGA, CO.NOME_CLIENTE_ENTREGA ENT_NOME,
			IF(CO.DATA_PEDIDO IS NULL OR CO.DATA_PEDIDO < '1900-01-02', ${dt('CO.DATA_CADASTRO')}, ${dt('CO.DATA_PEDIDO')}) DATA_PEDIDO, ${dt('CO.PREVISAO_ENTREGA')} PREVISAO,
			TP.TIPO TIPO_PEDIDO, V.NOME VEND_NOME, V.APELIDO VEND_APELIDO, TR.RAZAO_SOCIAL TRANSP, TR.CNPJ TRANSP_CNPJ,
			${clienteColunas('C')},
			${entregaCliente('C')},
			${EMPRESA_COLUNAS}${rastreio}
		FROM ${PRI()}.cad_orca CO
		LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = CO.CLIENTE
		LEFT JOIN ${PUB()}.cad_vend V ON V.CODIGO = CO.VENDEDOR
		LEFT JOIN ${PUB()}.cad_forn TR ON TR.CODIGO = CO.TRANSPORTADORA AND CO.TRANSPORTADORA > 0
		LEFT JOIN ${PUB()}.tipos_pedidos TP ON TP.CODIGO = CO.TIPO_PEDIDO AND CO.TIPO_PEDIDO > 0
		LEFT JOIN ${PRI()}.empresas E ON E.FILIAL = CO.FILIAL
		WHERE CO.CODIGO IN (:ids)${await filiais.condicao(req, 'CO.FILIAL')}
		ORDER BY FIELD(CO.CODIGO, :ids)`, { ids });
}

/** Itens dos pedidos (pro_orca) com produto, grupo, marca, preço da tabela do item e local no setor escolhido. */
async function lerItensPedido(ids, setor) {
	if (!ids.length) return [];
	// precos-somente-leitura: só lê o preço da tabela do item para a etiqueta (A16 do desktop)
	return consultar(`SELECT PO.ORCAMENTO, PO.SEQUENCIA, PO.PRODUTO, PO.COMPLEMENTO, PO.UNIDADE, PO.QUANTIDADE, PO.QTDE_SEPARADA, PO.UNITARIO,
			PO.ORDEM_COMPRA, PO.ITEM_ORDEM_COMPRA, P.DESCRICAO, P.DESCR_REDUZ, P.NUM_FABRICANTE, P.NUM_ORIGINAL, P.OUTRO_COD, P.peso PESO, P.VOLUMES,
			P.CUSTO_MEDIO, P.ULT_CUSTO, G.NOME GRUPO, M.DESCRICAO MARCA, CT.NOME CONTATO,
			(SELECT CONCAT_WS('|', CC.DESCRICAO, CC.UNIDADE, IFNULL(CC.TIPO, 'NUMERO'), CP.VALOR) FROM ${PUB()}.carac_prod CP
				LEFT JOIN ${PUB()}.caracteristicas CC ON CC.CODIGO = CP.CARAC
				WHERE CP.PRODUTO = PO.PRODUTO ORDER BY CP.CODIGO LIMIT 1) CARACTERISTICA,
			(SELECT PT.PRECO FROM ${PUB()}.prod_tabprecos PT WHERE PT.TABELA = PO.TABELA AND PT.PRODUTO = PO.PRODUTO LIMIT 1) PRECO_TABELA,
			(SELECT PS.LOCAL_PRODUTO FROM ${PRI()}.prod_setor PS WHERE PS.PRODUTO = PO.PRODUTO AND PS.SETOR = :setor LIMIT 1) LOCAL_SETOR
		FROM ${PRI()}.pro_orca PO
		LEFT JOIN ${PUB()}.cad_prod P ON P.CODIGO = PO.PRODUTO
		LEFT JOIN ${PUB()}.cad_pgru G ON G.CODIGO = P.GRUPO AND P.GRUPO > 0
		LEFT JOIN ${PUB()}.cad_pmar M ON M.CODIGO = P.MARCA AND P.MARCA > 0
		LEFT JOIN ${PUB()}.cli_cont CT ON CT.CODIGO = PO.CONTATO_ID AND PO.CONTATO_ID > 0
		WHERE PO.ORCAMENTO IN (:ids)
		ORDER BY PO.ORCAMENTO, PO.SEQUENCIA`, { ids, setor: Number(setor) || 0 });
}

/** Características informadas nos itens dos pedidos (carac_orca): valor e unidade, na ordem em que foram gravadas. */
async function lerCaracteristicasPedido(ids) {
	if (!ids.length) return [];
	return consultar(`SELECT CO.ORCAMENTO, CO.SEQUENCIA, CO.VALOR, CA.UNIDADE FROM ${PRI()}.carac_orca CO
		LEFT JOIN ${PUB()}.caracteristicas CA ON CA.CODIGO = CO.CARAC
		WHERE CO.ORCAMENTO IN (:ids) ORDER BY CO.ORCAMENTO, CO.SEQUENCIA, CO.CODIGO`, { ids });
}

/**
 * Características de um item do pedido: os textos ("2,50 M") e a quantidade de peças (quantidade ÷ produto dos valores,
 * como EtiqPedidos.pas; sem característica ou com valor zero, a própria quantidade).
 */
function caracteristicasDoItem(item, caracteristicas, casas = 2) {
	const doItem = caracteristicas.filter((c) => Number(c.ORCAMENTO) === Number(item.ORCAMENTO) && Number(c.SEQUENCIA) === Number(item.SEQUENCIA));
	const produto = doItem.reduce((total, c) => total * (Number(c.VALOR) || 0), 1);
	const qtd = Number(item.QUANTIDADE) || 0;
	return { textos: doItem.map((c) => juntar([quantidade(c.VALOR, casas), c.UNIDADE], ' ')), quantidade: produto > 0 ? qtd / produto : qtd };
}

function valoresPedido(r) {
	const casas = casasDe(r);
	return {
		'pedido.numero': String(r.CODIGO), 'pedido.data': r.DATA_PEDIDO || '', 'pedido.codigo_externo': Number(r.COD_EXTERNO) > 0 ? String(r.COD_EXTERNO) : '',
		'pedido.identificacao': limpo(r.ID_INTERNA), 'pedido.numero_cliente': limpo(r.NUMERO_CLI), 'pedido.tipo': limpo(r.TIPO_PEDIDO), 'pedido.situacao': limpo(r.SITUACAO),
		'pedido.previsao_entrega': r.PREVISAO || '', 'pedido.volumes': Number(r.VOLUMES) > 0 ? quantidade(r.VOLUMES, casas.qtde) : '',
		'pedido.peso_bruto': Number(r.PESO_BRUTO) > 0 ? numero(r.PESO_BRUTO, 2) : '', 'pedido.peso_liquido': Number(r.PESO_LIQUIDO) > 0 ? numero(r.PESO_LIQUIDO, 2) : '',
		'pedido.valor_total': numero(r.TOTAL_GERAL, 2), 'pedido.vendedor': limpo(r.VEND_NOME), 'pedido.vendedor_apelido': limpo(r.VEND_APELIDO),
		'pedido.contato': limpo(r.CONTATO), 'pedido.observacao_entrega': limpo(r.INFO_ENTREGA), 'pedido.transportadora': limpo(r.TRANSP),
		'pedido.transportadora_cnpj': limpo(r.TRANSP_CNPJ), 'pedido.rastreio': limpo(r.RASTREIO),
		...pessoa('cliente', r),
		...entrega(r, limpo(r.P_NOME)),
		...empresa(r),
	};
}

function valoresItemPedido(i, casas, podeCusto, caracteristicas = []) {
	const doPedido = caracteristicasDoItem(i, caracteristicas, casas.qtde);
	return {
		'item.sequencia': String(i.SEQUENCIA), 'item.codigo': String(i.PRODUTO || ''), 'item.codigo_barras': limpo(i.NUM_FABRICANTE),
		'item.referencia': limpo(i.NUM_ORIGINAL), 'item.outro_codigo': limpo(i.OUTRO_COD), 'item.descricao': limpo(i.DESCRICAO),
		'item.descricao_reduzida': limpo(i.DESCR_REDUZ) || limpo(i.DESCRICAO), 'item.complemento': limpo(i.COMPLEMENTO), 'item.grupo': limpo(i.GRUPO),
		'item.marca': limpo(i.MARCA), 'item.unidade': limpo(i.UNIDADE), 'item.quantidade': quantidade(i.QUANTIDADE, casas.qtde),
		'item.quantidade_separada': quantidade(i.QTDE_SEPARADA, casas.qtde), 'item.peso': Number(i.PESO) > 0 ? numero(i.PESO, 2) : '',
		'item.preco_unitario': numero(i.UNITARIO, casas.unit), 'item.preco_venda': i.PRECO_TABELA === null || i.PRECO_TABELA === undefined ? '' : numero(i.PRECO_TABELA, casas.unit),
		'item.custo_medio': podeCusto ? numero(i.CUSTO_MEDIO, casas.unit) : '', 'item.ultimo_custo': podeCusto ? numero(i.ULT_CUSTO, casas.unit) : '',
		'item.local': limpo(i.LOCAL_SETOR), 'item.ordem_compra': limpo(i.ORDEM_COMPRA), 'item.item_ordem_compra': Number(i.ITEM_ORDEM_COMPRA) > 0 ? String(i.ITEM_ORDEM_COMPRA) : '',
		'item.contato': limpo(i.CONTATO), 'item.volumes_produto': Number(i.VOLUMES) > 0 ? quantidade(i.VOLUMES, 2) : '',
		'item.caracteristica': caracteristica(i.CARACTERISTICA),
		'item.caracteristica_pedido1': doPedido.textos[0] || '', 'item.caracteristica_pedido2': doPedido.textos[1] || '', 'item.caracteristica_pedido3': doPedido.textos[2] || '',
		'item.quantidade_caracteristica': quantidade(doPedido.quantidade, casas.qtde),
	};
}

/**
 * Primeira característica do produto como a etiqueta de despacho do desktop: "descrição/unidade/valor"; valor do tipo
 * NUMERO sem os zeros à direita (o cadastro grava "45,0000000").
 */
function caracteristica(bruto) {
	if (!bruto) return '';
	const [descricao = '', unidade = '', tipo = 'NUMERO', ...resto] = String(bruto).split('|');
	let valor = resto.join('|').trim();
	if (tipo !== 'TEXTO' && valor !== '') {
		const n = Number(valor.replace(/\./g, '').replace(',', '.'));
		if (Number.isFinite(n)) valor = n.toLocaleString('pt-BR', { maximumFractionDigits: 4, useGrouping: false });
	}
	return [limpo(descricao), limpo(unidade), valor].join('/');
}

const VARIAVEIS_CARACTERISTICA_PEDIDO = ['item.caracteristica_pedido1', 'item.caracteristica_pedido2', 'item.caracteristica_pedido3', 'item.quantidade_caracteristica'];
const VARIAVEIS_VOLUME_COTACAO = ['volume.peso', 'volume.largura', 'volume.altura', 'volume.comprimento', 'volume.medidas', 'volume.cubagem'];

/**
 * Volumes da cotação de frete dos pedidos (cotacao_frete_pedido + item_cotacao_frete_pedido, a primeira cotação de cada
 * pedido, como o desktop) e a unidade das medidas da integração Datafrete da empresa (METRO; senão centímetros).
 * Sem as tabelas (base antiga), nenhum volume.
 */
async function lerVolumesCotacao(ids) {
	if (!ids.length) return [];
	return consultar(`SELECT Q.PEDIDO_ID, I.ITEM, I.PESO, I.LARGURA, I.ALTURA, I.COMPRIMENTO,
			(SELECT D.CARACTERISTICA_UNIDADEMEDIDA FROM ${PRI()}.integracao_datafrete D WHERE D.EMPRESA_ID = CO.FILIAL AND D.ATIVO = 'S' LIMIT 1) UNIDADE
		FROM ${PRI()}.cotacao_frete_pedido Q
		JOIN ${PRI()}.item_cotacao_frete_pedido I ON I.COTACAO_FRETE_PEDIDO_ID = Q.ID
		JOIN ${PRI()}.cad_orca CO ON CO.CODIGO = Q.PEDIDO_ID
		WHERE Q.PEDIDO_ID IN (:ids) AND Q.ID = (SELECT MIN(Q2.ID) FROM ${PRI()}.cotacao_frete_pedido Q2 WHERE Q2.PEDIDO_ID = Q.PEDIDO_ID)
		ORDER BY Q.PEDIDO_ID, I.ITEM`, { ids }).catch(() => []);
}

/** Valores de um volume da cotação (peso em kg; medidas na unidade da integração; cubagem em m³). */
function valoresVolumeCotacao(i) {
	const metro = String(i.UNIDADE || '').trim().toUpperCase() === 'METRO';
	const l = Number(i.LARGURA) || 0, a = Number(i.ALTURA) || 0, c = Number(i.COMPRIMENTO) || 0;
	const cubagem = l * a * c / (metro ? 1 : 1000000);
	const med = (x) => (Number.isInteger(x) ? String(x) : numero(x, 2));
	return {
		'volume.peso': Number(i.PESO) > 0 ? numero(i.PESO, 2) : '',
		'volume.largura': l > 0 ? numero(l, 2) : '', 'volume.altura': a > 0 ? numero(a, 2) : '', 'volume.comprimento': c > 0 ? numero(c, 2) : '',
		'volume.medidas': l > 0 && a > 0 && c > 0 ? `${med(l)} x ${med(a)} x ${med(c)} ${metro ? 'm' : 'cm'}` : '',
		'volume.cubagem': cubagem > 0 ? numero(cubagem, 4) : '',
	};
}

/** Documentos de pedido (cada um com os itens) no formato de services/etiquetas/expansao.js. */
async function pedidos(req, ids, { setor, usadas = new Set(), podeCusto = false } = {}) {
	const linhas = await lerPedidos(req, ids, usadas);
	const precisaItens = [...usadas].some((c) => c.startsWith('item.')) || usadas.has('*itens');
	const itens = precisaItens ? await lerItensPedido(linhas.map((l) => l.CODIGO), setor) : [];
	const caracteristicas = VARIAVEIS_CARACTERISTICA_PEDIDO.some((c) => usadas.has(c)) ? await lerCaracteristicasPedido(linhas.map((l) => l.CODIGO)) : [];
	const precisaVolumes = VARIAVEIS_VOLUME_COTACAO.some((c) => usadas.has(c));
	const volumesCotacao = precisaVolumes ? await lerVolumesCotacao(linhas.map((l) => l.CODIGO)) : [];
	return linhas.map((r) => {
		const casas = casasDe(r);
		const doPedido = volumesCotacao.filter((v) => Number(v.PEDIDO_ID) === Number(r.CODIGO));
		return {
			id: r.CODIGO, filial: r.FILIAL, rotulo: `Pedido ${r.CODIGO}`, volumes: Number(r.VOLUMES) || doPedido.length,
			// volume n da etiqueta = ITEM n da cotação de frete (sem a cotação, as variáveis ficam em branco)
			...(doPedido.length ? { volumesDetalhe: doPedido.map(valoresVolumeCotacao) } : {}),
			valores: { ...valoresPedido(r), _filial: r.FILIAL },
			itens: itens.filter((i) => i.ORCAMENTO === r.CODIGO).map((i) => ({
				seq: i.SEQUENCIA, quantidade: Number(i.QUANTIDADE) || 0, volumesProduto: Number(i.VOLUMES) || 0,
				valores: valoresItemPedido(i, casas, podeCusto, caracteristicas),
			})),
		};
	});
}

// ------------------------------------------------------------------ faturamento
const destIf = (c, f) => `IF(N.CLI_FOR = 'F', ${f}, ${c})`;
/** Entrega da nota: endereço gravado na nota; senão o de entrega do cliente (com CEP) ou o principal; fornecedor: o dele. */
const entregaNota = () => [['ENDERECO', 'ENDERECO'], ['NUMERO', 'NUMERO'], ['COMPLEMENTO', 'COMPL'], ['BAIRRO', 'BAIRRO'], ['CEP', 'CEP'], ['CIDADE', 'CIDADE'], ['ESTADO', 'UF']]
	.map(([c, a]) => `IF(TRIM(N.ENDERECO_CLI_FOR) <> '', N.${c}_CLI_FOR, ${destIf(`IF(${cepEntrega('C')}, C.${c}_E, C.${c})`, `F.${c}`)}) ENT_${a}`).join(',\n\t');

async function lerNotas(req, ids, usadas) {
	if (!ids.length) return [];
	const extrasSql = [];
	if (usadas.has('nota.rastreio')) extrasSql.push(`(SELECT r.COD_RASTREIO FROM ${PRI()}.codigo_rastreamento r WHERE r.COD_NF = N.CODIGO AND r.COD_RASTREIO <> '' ORDER BY r.CODIGO DESC LIMIT 1) RASTREIO`);
	if (usadas.has('nota.pedido_compra')) extrasSql.push(`(SELECT GROUP_CONCAT(pc.PEDIDO_COMPRA_ID ORDER BY pc.PEDIDO_COMPRA_ID SEPARATOR ', ') FROM ${PRI()}.pedido_compra_automatico pc WHERE N.PEDIDO > 0 AND pc.PEDIDO_VENDA_ID = N.PEDIDO) PEDIDO_COMPRA`);
	if (usadas.has('nota.protocolo_data') || usadas.has('nota.autorizacao')) extrasSql.push(`(SELECT SUBSTRING(x.XML_NFE, LOCATE('<dhRecbto>', x.XML_NFE) + 10, 25) FROM ${PRI()}.xml_fatur x WHERE x.FATUR = N.CODIGO AND LOCATE('<dhRecbto>', x.XML_NFE) > 0 ORDER BY x.CODIGO DESC LIMIT 1) DH_RECBTO`);
	return consultar(`SELECT N.CODIGO, N.FILIAL, N.NUMERO_NF, N.CHAVE_NFE, N.PROTOCOLO_NFE, N.AMBIENTE_NFE, N.SITUACAO_NFE, N.CANCELADA,
			DATE_FORMAT(N.DATA_HORA_CONTINGENCIA, '%d/%m/%Y %H:%i') CONTINGENCIA,
			${dt('N.DATA_EMISSAO')} EMISSAO, ${dt('N.DATA_SAIDA_ENTRADA')} SAIDA, IF(N.HORA_SAIDA_ENTRADA IS NULL, '', TIME_FORMAT(N.HORA_SAIDA_ENTRADA, '%H:%i')) HORA_SAIDA,
			N.TOTAL_NF, N.TOTAL_PRODUTOS, N.PESO_BRUTO, N.PESO_LIQUIDO, N.QUANTIDADE VOLUMES, N.ESPECIE, N.MARCA MARCA_VOL, N.NUMERO NUMERACAO_VOL,
			N.PEDIDO, N.ID_INTERNA, N.FRETE, N.PLACA_VEICULO, N.ESTADO_VEICULO, N.CLI_FOR,
			CONCAT_WS(' ', N.DADOS1, N.DADOS2, N.DADOS3, N.DADOS4, N.DADOS5) DADOS,
			S.SERIE, T.ENT_SAI, T.NOME NATUREZA, TR.RAZAO_SOCIAL TRANSP, TR.CNPJ TRANSP_CNPJ,
			N.CODIGO_CLI_FOR P_CODIGO, ${destIf('C.NOME', 'F.RAZAO_SOCIAL')} P_NOME, ${destIf('C.APELIDO', 'F.NOME_FANTASIA')} P_APELIDO,
			${destIf('C.CPF', 'F.CNPJ')} P_DOC, ${destIf('C.RG', 'F.INSCRICAO')} P_IE, ${destIf('C.ENDERECO', 'F.ENDERECO')} P_ENDERECO,
			${destIf('C.NUMERO', 'F.NUMERO')} P_NUMERO, ${destIf('C.COMPLEMENTO', 'F.COMPLEMENTO')} P_COMPL, ${destIf('C.BAIRRO', 'F.BAIRRO')} P_BAIRRO,
			${destIf('C.CEP', 'F.CEP')} P_CEP, ${destIf('C.CIDADE', 'F.CIDADE')} P_CIDADE, ${destIf('C.ESTADO', 'F.ESTADO')} P_UF, ${destIf('C.PAIS', 'F.PAIS')} P_PAIS,
			${destIf('C.TELEFONE_COM', 'F.TELEFONE')} P_FONE, ${destIf('C.TELEFONE_RES', "''")} P_FONE_RES, ${destIf('C.CELULAR', "''")} P_CELULAR,
			N.NOME_CLIENTE_ENTREGA ENT_NOME, ${destIf(`IF(${cepEntrega('C')}, C.PAIS_E, C.PAIS)`, 'F.PAIS')} ENT_PAIS,
			${entregaNota()},
			${EMPRESA_COLUNAS}${extrasSql.length ? `, ${extrasSql.join(', ')}` : ''}
		FROM ${PRI()}.cad_nf N
		LEFT JOIN ${PRI()}.series S ON S.CODIGO = N.SERIE
		LEFT JOIN ${PRI()}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO
		LEFT JOIN ${PUB()}.cad_forn TR ON TR.CODIGO = N.TRANSPORTADORA AND N.TRANSPORTADORA > 0
		LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = N.CODIGO_CLI_FOR AND N.CLI_FOR <> 'F'
		LEFT JOIN ${PUB()}.cad_forn F ON F.CODIGO = N.CODIGO_CLI_FOR AND N.CLI_FOR = 'F'
		LEFT JOIN ${PRI()}.empresas E ON E.FILIAL = N.FILIAL
		WHERE N.CODIGO IN (:ids)${await filiais.condicao(req, 'N.FILIAL')}
		ORDER BY FIELD(N.CODIGO, :ids)`, { ids });
}

async function lerItensNota(ids) {
	if (!ids.length) return [];
	return consultar(`SELECT M.CHAVE_MVTO, M.ITEM, M.PRODUTO, M.COMPLEMENTO, M.UNIDADE, M.QUANTIDADE, P.DESCRICAO, P.DESCR_REDUZ, P.NUM_FABRICANTE,
			P.NUM_ORIGINAL, P.OUTRO_COD, P.peso PESO, P.VOLUMES, P.CUSTO_MEDIO
		FROM ${PRI()}.mvto_produtos M
		LEFT JOIN ${PUB()}.cad_prod P ON P.CODIGO = M.PRODUTO
		WHERE M.TIPO = 'F' AND M.CHAVE_MVTO IN (:ids)
		ORDER BY M.CHAVE_MVTO, M.ITEM, M.CODIGO`, { ids });
}

/** "dd/mm/aaaa hh:mm:ss" do dhRecbto do XML (2026-11-10T10:01:00-03:00). */
function dataHoraXml(v) {
	const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2}:\d{2})/.exec(String(v || ''));
	return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}` : '';
}

function valoresNota(r) {
	const casas = casasDe(r);
	const protocolo = limpo(r.PROTOCOLO_NFE);
	const dataProt = dataHoraXml(r.DH_RECBTO);
	const autorizacao = protocolo
		? `Protocolo de autorização: ${protocolo}${dataProt ? ` - ${dataProt}` : ''}`
		: r.CONTINGENCIA ? `Emitida em contingência em ${r.CONTINGENCIA}` : 'NF-e sem protocolo de autorização';
	const volumes = Number(r.VOLUMES) || 0;
	const saida = r.ENT_SAI === 'S';
	return {
		'nota.numero': String(r.NUMERO_NF || ''), 'nota.numero_formatado': numeroNota(r.NUMERO_NF), 'nota.serie': limpo(r.SERIE) || '',
		'nota.serie_numero': `${limpo(r.SERIE) || ''}-${r.NUMERO_NF || ''}`, 'nota.chave': String(r.CHAVE_NFE || '').replace(/\D/g, ''),
		'nota.chave_formatada': chaveFormatada(r.CHAVE_NFE), 'nota.protocolo': protocolo, 'nota.protocolo_data': dataProt, 'nota.autorizacao': autorizacao,
		'nota.aviso_ambiente': Number(r.AMBIENTE_NFE) === 2 ? 'EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO - SEM VALOR FISCAL' : '',
		'nota.emissao': r.EMISSAO || '', 'nota.saida': r.SAIDA || '', 'nota.hora_saida': r.HORA_SAIDA || '',
		'nota.tipo_operacao': saida ? '1' : '0', 'nota.tipo_operacao_texto': saida ? 'Saída' : 'Entrada', 'nota.natureza': limpo(r.NATUREZA),
		'nota.valor_total': numero(r.TOTAL_NF, 2), 'nota.valor_produtos': numero(r.TOTAL_PRODUTOS, 2),
		'nota.peso_bruto': Number(r.PESO_BRUTO) > 0 ? numero(r.PESO_BRUTO, 2) : '', 'nota.peso_liquido': Number(r.PESO_LIQUIDO) > 0 ? numero(r.PESO_LIQUIDO, 2) : '',
		'nota.peso_por_volume': Number(r.PESO_BRUTO) > 0 && volumes > 0 ? numero(Number(r.PESO_BRUTO) / volumes, 2) : (Number(r.PESO_BRUTO) > 0 ? numero(r.PESO_BRUTO, 2) : ''),
		'nota.volumes': volumes > 0 ? quantidade(volumes, casas.qtde) : '', 'nota.especie': limpo(r.ESPECIE), 'nota.marca_volumes': limpo(r.MARCA_VOL),
		'nota.numeracao_volumes': limpo(r.NUMERACAO_VOL), 'nota.pedido': Number(r.PEDIDO) > 0 ? String(r.PEDIDO) : '', 'nota.identificacao': limpo(r.ID_INTERNA),
		'nota.pedido_compra': limpo(r.PEDIDO_COMPRA), 'nota.rastreio': limpo(r.RASTREIO), 'nota.dados_adicionais': limpo(r.DADOS),
		'transporte.transportadora': limpo(r.TRANSP), 'transporte.cnpj': limpo(r.TRANSP_CNPJ), 'transporte.placa': limpo(r.PLACA_VEICULO),
		'transporte.uf_veiculo': limpo(r.ESTADO_VEICULO), 'transporte.modalidade': FRETE[r.FRETE] || '',
		...pessoa('destinatario', r),
		...entrega(r, limpo(r.P_NOME)),
		...empresa(r),
	};
}

function valoresItemNota(i, casas, podeCusto) {
	return {
		'item.sequencia': String(i.ITEM || ''), 'item.codigo': String(i.PRODUTO || ''), 'item.descricao': limpo(i.DESCRICAO),
		'item.descricao_reduzida': limpo(i.DESCR_REDUZ) || limpo(i.DESCRICAO), 'item.referencia': limpo(i.NUM_ORIGINAL), 'item.outro_codigo': limpo(i.OUTRO_COD),
		'item.codigo_barras': limpo(i.NUM_FABRICANTE), 'item.complemento': limpo(i.COMPLEMENTO), 'item.unidade': limpo(i.UNIDADE),
		'item.quantidade': quantidade(i.QUANTIDADE, casas.qtde), 'item.peso': Number(i.PESO) > 0 ? numero(i.PESO, 2) : '',
		'item.volumes_produto': Number(i.VOLUMES) > 0 ? quantidade(i.VOLUMES, 2) : '', 'item.custo_medio': podeCusto ? numero(i.CUSTO_MEDIO, casas.unit) : '',
	};
}

async function notas(req, ids, { usadas = new Set(), podeCusto = false } = {}) {
	const linhas = await lerNotas(req, ids, usadas);
	const precisaItens = [...usadas].some((c) => c.startsWith('item.')) || usadas.has('*itens');
	const itens = precisaItens ? await lerItensNota(linhas.map((l) => l.CODIGO)) : [];
	return linhas.map((r) => {
		const casas = casasDe(r);
		const doDoc = itens.filter((i) => i.CHAVE_MVTO === r.CODIGO);
		return {
			id: r.CODIGO, filial: r.FILIAL, rotulo: `Nota ${limpo(r.SERIE) || ''}-${r.NUMERO_NF}`, volumes: Number(r.VOLUMES) || 0,
			cancelada: r.CANCELADA === 'S' || r.SITUACAO_NFE === 'C', autorizada: r.SITUACAO_NFE === 'A', temChave: /^\d{44}$/.test(String(r.CHAVE_NFE || '').replace(/\D/g, '')),
			valores: { ...valoresNota(r), _filial: r.FILIAL },
			itens: doDoc.map((i, n) => ({ seq: i.ITEM || n + 1, quantidade: Number(i.QUANTIDADE) || 0, volumesProduto: Number(i.VOLUMES) || 0, valores: valoresItemNota(i, casas, podeCusto) })),
		};
	});
}

// ------------------------------------------------------------------ caixas da separação
/**
 * Pedidos com as caixas da separação (caixa_separacao): por padrão as ainda não faturadas (como EtiquetaOrc.pas);
 * `caixasPorPedido` ({ pedido: [ids] }) escolhe caixas específicas; `incluirFaturadas` traz todas.
 * Numeração n/total entre todas as caixas do pedido (a caixa 2 de 3 continua "2/3" mesmo que a 1 já tenha sido faturada).
 */
async function caixas(req, ids, { usadas = new Set(), caixasPorPedido = {}, incluirFaturadas = false } = {}) {
	const docs = await pedidos(req, ids, { usadas: new Set([...usadas].filter((c) => !c.startsWith('item.'))) });
	if (!docs.length) return [];
	const todas = await consultar(`SELECT ID, ORCAMENTO, CODIGO_BARRAS_CAIXA, PESO, QTDE_SEPARADA, FATURADA FROM ${PRI()}.caixa_separacao
		WHERE ORCAMENTO IN (:ids) ORDER BY ORCAMENTO, ID`, { ids: docs.map((d) => d.id) });
	return docs.map((d) => {
		const doPedido = todas.filter((c) => c.ORCAMENTO === d.id);
		const escolhidas = (caixasPorPedido[d.id] || caixasPorPedido[String(d.id)] || []).map(Number);
		const lista = doPedido.map((c, i) => ({ c, numero: i + 1 }))
			.filter(({ c }) => (escolhidas.length ? escolhidas.includes(c.ID) : incluirFaturadas || c.FATURADA !== 'S'));
		const total = doPedido.length;
		return {
			...d, rotulo: `Pedido ${d.id}`, volumes: lista.length,
			volumesDetalhe: lista.map(({ c, numero: n }) => ({
				'caixa.numero': String(n), 'caixa.total': String(total), 'caixa.texto': `${n}/${total}`, 'caixa.codigo': String(c.ID),
				'caixa.codigo_barras': limpo(c.CODIGO_BARRAS_CAIXA) || String(c.ID), 'caixa.peso': Number(c.PESO) > 0 ? numero(c.PESO, 2) : '',
				'caixa.quantidade': quantidade(c.QTDE_SEPARADA, 2), 'caixa.faturada': c.FATURADA === 'S' ? 'Sim' : 'Não',
				'volume.numero': String(n), 'volume.total': String(total), 'volume.texto': `${n}/${total}`,
			})),
			caixasIds: lista.map(({ c }) => c.ID),
			semCaixa: doPedido.length === 0,
		};
	});
}

// ------------------------------------------------------------------ endereços do estoque
/** Valores de um endereço (linha de lerEnderecos). */
function valoresEndereco(r) {
	const seta = String(r.SETA || '').trim().toUpperCase();
	const area = limpo(r.AREA);
	const setor = limpo(r.SETOR);
	return {
		'endereco.codigo': String(r.CODIGO), 'endereco.nome': String(r.NOME ?? '').trim(), 'endereco.area': area, 'endereco.setor': setor,
		'endereco.area_setor': [area, setor].filter(Boolean).join(' / '), 'endereco.setor_estoque': limpo(r.SETOR_ESTOQUE),
		'endereco.empresa': limpo(r.EMPRESA_NOME) || (r.FILIAL ? `Empresa ${r.FILIAL}` : ''), 'endereco.empresa_codigo': r.FILIAL ? String(r.FILIAL) : '',
		'endereco.seta': variaveis.SETAS[seta] || '', 'endereco.seta_codigo': variaveis.SETAS[seta] ? seta : '',
		...empresa(r),
	};
}

/**
 * Endereços (principal.enderecamento) das empresas liberadas, com área, setor de endereçamento, setor de estoque e a
 * empresa. Os inativos vêm marcados (`inativo`): a geração não os imprime (decisão 7: somem do QR Code e das buscas).
 */
async function enderecos(req, ids) {
	if (!ids.length) return [];
	const coluna = await require('../enderecamento/comum').colunaNomeEmpresa();
	const linhas = await consultar(`SELECT en.codigo CODIGO, en.nome NOME, en.seta SETA, en.ativo ATIVO, en.id_filial FILIAL,
			a.descricao AREA, st.descricao SETOR, TRIM(se.NOME) SETOR_ESTOQUE,
			TRIM(COALESCE(NULLIF(TRIM(E.${coluna}), ''), NULLIF(TRIM(E.NOME_FANTASIA), ''), E.RAZAO_SOCIAL)) EMPRESA_NOME,
			${EMPRESA_COLUNAS}
		FROM ${PRI()}.enderecamento en
		LEFT JOIN ${PRI()}.enderecamento_area a ON a.codigo = en.id_area
		LEFT JOIN ${PRI()}.enderecamento_setor st ON st.codigo = en.id_setor
		LEFT JOIN ${PRI()}.setores se ON se.CODIGO = a.setor_id
		LEFT JOIN ${PRI()}.empresas E ON E.FILIAL = en.id_filial
		WHERE en.codigo IN (:ids)${await filiais.condicao(req, 'en.id_filial')}
		ORDER BY FIELD(en.codigo, :ids)`, { ids });
	return linhas.map((r) => ({
		id: Number(r.CODIGO), filial: r.FILIAL, rotulo: `Endereço ${String(r.NOME ?? '').trim()}`, volumes: 0, inativo: Number(r.ATIVO) !== 1,
		valores: { ...valoresEndereco(r), _filial: r.FILIAL }, itens: [],
	}));
}

// ------------------------------------------------------------------ clientes (mala direta)
/**
 * Empresa das variáveis empresa.* da mala direta (cliente não pertence a uma empresa): a escolhida na geração ou a do
 * modelo; sem nenhuma, a primeira liberada ao usuário. Empresa não liberada: 404, como um registro que não existe.
 */
async function empresaDaMalaDireta(req, filial) {
	const pedida = Number(filial) || 0;
	if (pedida && !(await filiais.liberada(req, pedida))) throw Object.assign(new Error('Empresa não encontrada (ou não liberada para você).'), { status: 404 });
	const [linha] = await consultar(`SELECT E.FILIAL, ${EMPRESA_COLUNAS} FROM ${PRI()}.empresas E
		WHERE ${pedida ? 'E.FILIAL = :filial' : '1 = 1'}${pedida ? '' : await filiais.condicao(req, 'E.FILIAL')}
		ORDER BY E.FILIAL LIMIT 1`, { filial: pedida });
	if (!linha) throw Object.assign(new Error(pedida ? 'Empresa não encontrada.' : 'Nenhuma empresa liberada para você.'), { status: 404 });
	return linha;
}

/** Valores de um cliente/sócio da mala direta (linha de services/mala_direta/clientes, registro da tela e a empresa). */
function valoresCliente(r, reg = {}, emp = {}) {
	const dadosTela = Array.isArray(reg.dados) ? reg.dados : [reg.dados1, reg.dados2, reg.dados3];
	const qtd = Number(reg.quantidade);
	const paisCod = String(r.P_PAIS_COD || '').trim();
	return {
		...pessoa('cliente', { ...r, P_PAIS: !paisCod || paisCod === '1058' ? '1058' : (limpo(r.P_PAIS_NOME) || paisCod) }),
		'cliente.endereco_numero': juntar([r.P_ENDERECO, r.P_NUMERO], ', '), 'cliente.contato': limpo(r.CONTATO), 'cliente.email': limpo(r.P_EMAIL),
		'cliente.nascimento': r.P_NASC || '', 'cliente.vendedor_codigo': Number(r.VEND_CODIGO) > 0 ? String(r.VEND_CODIGO) : '',
		'cliente.vendedor': limpo(r.VEND_NOME), 'cliente.vendedor_apelido': limpo(r.VEND_APELIDO),
		'socio.nome': limpo(r.SOCIO), 'socio.cpf': limpo(r.SOCIO_CPF), 'socio.nascimento': r.SOCIO_NASC || '',
		// Quantidade da tela (o desktop começa com 1); dados adicionais até 200 caracteres
		'mala.quantidade': Number.isFinite(qtd) && reg.quantidade !== '' && reg.quantidade !== undefined && reg.quantidade !== null ? String(qtd) : '1',
		'mala.dados1': String(dadosTela[0] ?? '').slice(0, 200), 'mala.dados2': String(dadosTela[1] ?? '').slice(0, 200), 'mala.dados3': String(dadosTela[2] ?? '').slice(0, 200),
		...empresa(emp),
	};
}

/**
 * Clientes (ou sócios, com tipo SOCIOS) da mala direta no formato de services/etiquetas/expansao.js. `registros` = os
 * da tela (quantidade e dados adicionais por cliente); `endereco` = PRINCIPAL, COBRANCA ou ENTREGA.
 */
async function clientes(req, ids, { registros = [], endereco, tipo, filial } = {}) {
	if (!ids.length) return [];
	const malaDireta = require('../mala_direta/clientes');
	const socios = tipo === 'SOCIOS';
	const [emp, linhas] = await Promise.all([empresaDaMalaDireta(req, filial), malaDireta.linhasDaEtiqueta(ids, { endereco, tipo })]);
	const porId = new Map(registros.map((r) => [Number(r.id), r]));
	return linhas.map((r) => {
		const id = Number(socios ? r.SOCIO_ID : r.P_CODIGO);
		return {
			id, filial: emp.FILIAL, volumes: 0, itens: [],
			rotulo: socios ? `Sócio ${limpo(r.SOCIO)} (cliente ${r.P_CODIGO})` : `Cliente ${r.P_CODIGO}`,
			valores: { ...valoresCliente(r, porId.get(id), emp), _filial: emp.FILIAL },
		};
	});
}

// ------------------------------------------------------------------ produtos (mala direta)
const PARCELAS = [2, 3, 4, 5, 6, 10, 12];
const dataBr = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '');
const NOME_ORIGEM_LINHA = { ORCAMENTO: 'Orçamento', PEDIDO: 'Pedido', FATURAMENTO: 'Faturamento', LOTE_MONTAGEM: 'Lote de montagem' };

/** Preço com 2 casas e até as casas da empresa (32,93 e 1,865); zero em branco. */
const moedaDaEmpresa = (casas) => (x) => (Number(x) > 0 ? Number(x).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: Math.max(casas.unit, 2) }) : '');

/** O que a tela informa em cada linha das malas diretas por linha: quantidade, cópias e dados adicionais. */
const valoresDaLinha = (r, casas) => ({
	'linha.quantidade': quantidade(r.quantidade, casas.qtde), 'linha.copias': String(r.copias ?? 1), 'linha.dados_adicionais': String(r.dados_adicionais ?? '').slice(0, 200),
});

/** Documento de onde a linha veio (null = linha do cadastro). */
function valoresDoDocumento(d) {
	const codigo = (v) => (d && Number(v) > 0 ? String(v) : '');
	return {
		'documento.tipo': d ? NOME_ORIGEM_LINHA[d.ORIGEM] || '' : 'Cadastro', 'documento.numero': codigo(d && d.NUMERO), 'documento.pedido': codigo(d && d.PEDIDO),
		'documento.item': codigo(d && d.ITEM), 'documento.complemento': d ? limpo(d.COMPLEMENTO) : '', 'documento.cliente_codigo': codigo(d && d.CLI_CODIGO),
		'documento.cliente': d ? limpo(d.CLI_NOME) : '', 'documento.cidade': d ? limpo(d.CLI_CIDADE) : '', 'documento.uf': d ? limpo(d.CLI_UF) : '',
		'documento.transportadora': d ? limpo(d.TRANSP) : '', 'documento.tipo_pedido': d ? limpo(d.TIPO_PEDIDO) : '', 'documento.lote_montagem': codigo(d && d.LOTE_MONTAGEM),
	};
}

/**
 * Valores de uma linha da mala direta de produtos (services/mala_direta/produtos: carregarLinhas + precos) com as casas da
 * empresa (preço com 2 casas e até as casas da empresa: 32,93 e 1,865). Custos só com a 009.11. Preço, promoção e
 * datas vazios saem em branco (o desktop imprimia 0,00 e 30/12/1899).
 */
function valoresProduto(l, v, emp = {}, podeCusto = false) {
	const p = l.produto || {};
	const casas = casasDe(emp);
	const moeda = moedaDaEmpresa(casas);
	const lote = l.lote;
	const descricao = l.referencia && limpo(l.referencia.REFERENCIA) ? `${limpo(p.DESCRICAO)} / ${limpo(l.referencia.REFERENCIA)}` : limpo(p.DESCRICAO);
	return {
		'produto.codigo': String(p.CODIGO ?? ''), 'produto.codigo_barras': limpo(p.NUM_FABRICANTE),
		'produto.codigo_barras_unidade': limpo(l.unidade && l.unidade.CODIGO_BARRAS), 'produto.referencia': limpo(p.NUM_ORIGINAL),
		'produto.outro_codigo': limpo(p.OUTRO_COD), 'produto.descricao': descricao, 'produto.descricao_reduzida': limpo(p.DESCR_REDUZ),
		'produto.aplicacao': limpo(p.APLICACAO), 'produto.grupo': limpo(p.GRUPO_NOME), 'produto.subgrupo': limpo(p.SUBGRUPO_NOME),
		'produto.marca': limpo(p.MARCA_NOME), 'produto.grade': limpo(p.GRADE), 'produto.ncm': limpo(p.NCM),
		'produto.unidade': limpo(l.unidade && l.unidade.SIGLA), 'produto.volumes': Number(p.VOLUMES) > 0 ? quantidade(p.VOLUMES, 2) : '',
		'produto.local': limpo(l.local), 'produto.preco': moeda(v.preco), 'produto.promocao': moeda(v.promocao),
		'produto.validade_promocao': v.promocao > 0 ? dataBr(v.validade) : '', 'produto.preco_vigente': moeda(v.vigente),
		'produto.preco_minimo': moeda(v.minimo),
		...Object.fromEntries(PARCELAS.map((n) => [`produto.preco_${n}x`, v.preco > 0 ? numero(v.preco / n, 2) : ''])),
		'produto.tabela': limpo(l.tabela && l.tabela.descricao), 'produto.custo_medio': podeCusto ? moeda(v.custo_medio) : '',
		'produto.ultimo_custo': podeCusto ? moeda(v.ultimo_custo) : '',
		...valoresDaLinha(l.registro || {}, casas),
		'linha.serie_lote': lote ? [limpo(lote.LOTE), limpo(lote.SERIE)].filter(Boolean).join(' / ') : '',
		'linha.validade_lote': lote ? dataBr(lote.VALIDADE) : '', 'linha.fabricacao_lote': lote ? dataBr(lote.FABRICACAO) : '',
		'linha.referencia': limpo(l.referencia && l.referencia.REFERENCIA), 'linha.codigo_barras_referencia': limpo(l.referencia && l.referencia.COD_BARRAS),
		...valoresDoDocumento(l.doc),
		...empresa(emp),
	};
}

const decodificarPk = (x) => require('../../utils/helper.util').verificarDecodificarPk(x);

/** Registros da tela das linhas pedidas (a `linha` é o id do documento nas origens por linha). */
function registrosPedidos(registros, ids) {
	const pedidas = new Set(ids);
	return registros.filter((r) => pedidas.has(r.linha ?? r.id));
}

/** Documento de services/etiquetas/expansao.js de uma linha (sem volumes nem itens). */
const documentoDaLinha = (r, { nome, codigo, emp, valores }) => ({
	id: r.linha ?? r.id, registroId: codigo, filial: emp.FILIAL, volumes: 0, itens: [], rotulo: `${nome} ${codigo}${r.linha ? ` (linha ${r.linha})` : ''}`,
	valores: { ...valores, _filial: emp.FILIAL },
});

/**
 * Linhas da mala direta de produtos no formato de services/etiquetas/expansao.js. `registros` = os da tela, cada um com a
 * `linha` (posição na tela, o id do documento aqui) e os dados da linha; `ids` = as linhas pedidas. O mesmo produto pode
 * vir em várias linhas (outra unidade, tabela, série/lote ou documento).
 */
async function produtos(req, ids, { registros = [], podeCusto = false, setor, filial } = {}) {
	if (!ids.length) return [];
	const malaDireta = require('../mala_direta/produtos');
	const daTela = registrosPedidos(registros, ids);
	const normalizados = daTela.map((r) => malaDireta.registroDaGeracao({ ...r, id: r.produto_id ?? r.id }, decodificarPk));
	const [emp, { linhas, ctx }] = await Promise.all([empresaDaMalaDireta(req, filial), malaDireta.linhasDaEtiqueta(req, normalizados, { setor })]);
	return linhas.map((l, n) => {
		if (!l.produto) return null;
		return documentoDaLinha(daTela[n], { nome: 'Produto', codigo: l.registro.produto, emp, valores: valoresProduto(l, malaDireta.precos(l, ctx), emp, podeCusto) });
	}).filter(Boolean);
}

// ------------------------------------------------------------------ séries/lotes (mala direta)
/** Valores de uma linha de série/lote: os do produto (com a série/lote da linha) e os da série/lote. */
function valoresSerieLote(l, v, emp = {}, podeCusto = false) {
	const lote = l.lote || {};
	const fornecedor = Number(lote.FORNECEDOR) || 0;
	return {
		...valoresProduto(l, v, emp, podeCusto),
		'lote.codigo': String(lote.CODIGO ?? ''), 'lote.serie': limpo(lote.SERIE), 'lote.lote': limpo(lote.LOTE),
		'lote.fornecedor': fornecedor ? juntar([fornecedor, lote.FORNECEDOR_NOME], ' / ') : '', 'lote.fabricacao': dataBr(lote.FABRICACAO), 'lote.validade': dataBr(lote.VALIDADE),
	};
}

/** Linhas da mala direta de séries/lotes; o id de cada registro é o código da série/lote. */
async function seriesLotes(req, ids, { registros = [], podeCusto = false, setor, filial } = {}) {
	if (!ids.length) return [];
	const malaDireta = require('../mala_direta/series_lotes');
	const daTela = registrosPedidos(registros, ids);
	const normalizados = daTela.map((r) => malaDireta.registroDaGeracao(r, decodificarPk));
	const [emp, { linhas, ctx }] = await Promise.all([empresaDaMalaDireta(req, filial), malaDireta.linhasDaEtiqueta(req, normalizados, { setor })]);
	return linhas.map((l, n) => (l.produto && l.lote
		? documentoDaLinha(daTela[n], { nome: 'Série/lote', codigo: l.registro.lote, emp, valores: valoresSerieLote(l, malaDireta.precos(l, ctx), emp, podeCusto) })
		: null)).filter(Boolean);
}

// ------------------------------------------------------------------ grades (mala direta)
const SUFIXO_TABELA_GRADE = { padrao: '', consulta1: '_consulta1', consulta2: '_consulta2' };

/** Valores de uma linha da mala direta de grades (services/mala_direta/grades: carregarLinhas). `tabelas` = as três da etiqueta. */
function valoresGrade(l, tabelas, emp = {}, podeCusto = false) {
	const g = l.grade;
	const casas = casasDe(emp);
	const moeda = moedaDaEmpresa(casas);
	const precos = {};
	for (const [nome, sufixo] of Object.entries(SUFIXO_TABELA_GRADE)) {
		const p = l.precos[nome];
		precos[`grade.preco${sufixo}`] = moeda(p.preco);
		precos[`grade.promocao${sufixo}`] = moeda(p.promocao);
		precos[`grade.validade_promocao${sufixo}`] = p.promocao > 0 ? dataBr(p.validade) : '';
		precos[`grade.preco_vigente${sufixo}`] = moeda(p.vigente);
		precos[`grade.tabela${sufixo}`] = tabelas[nome].nome;
	}
	return {
		'grade.codigo': String(g.CODIGO), 'grade.codigo_barras': limpo(g.NUM_FABRICANTE), 'grade.referencia': limpo(g.NUM_ORIGINAL), 'grade.outro_codigo': limpo(g.OUTRO_COD),
		'grade.descricao': limpo(g.DESCRICAO), 'grade.descricao_reduzida': limpo(g.DESCR_REDUZ) || limpo(g.DESCRICAO), 'grade.grupo': limpo(g.GRUPO_NOME),
		'grade.subgrupo': limpo(g.SUBGRUPO_NOME), 'grade.marca': limpo(g.MARCA_NOME), 'grade.local': limpo(g.LOCAL_PRODUTO), ...precos,
		'grade.custo_medio': podeCusto ? moeda(l.custos.medio) : '', 'grade.ultimo_custo': podeCusto ? moeda(l.custos.ultimo) : '',
		...valoresDaLinha(l.registro, casas),
		...valoresDoDocumento(l.doc),
		...empresa(emp),
	};
}

/** Linhas da mala direta de grades; o id de cada registro é o código da grade. */
async function grades(req, ids, { registros = [], podeCusto = false, filial } = {}) {
	if (!ids.length) return [];
	const malaDireta = require('../mala_direta/grades');
	const daTela = registrosPedidos(registros, ids);
	const normalizados = daTela.map((r) => malaDireta.registroDaGeracao(r, decodificarPk));
	const [emp, { linhas, ctx }] = await Promise.all([empresaDaMalaDireta(req, filial), malaDireta.linhasDaEtiqueta(req, normalizados)]);
	return linhas.map((l, n) => (l.grade
		? documentoDaLinha(daTela[n], { nome: 'Grade', codigo: l.registro.codigo, emp, valores: valoresGrade(l, ctx.tabelas, emp, podeCusto) })
		: null)).filter(Boolean);
}

// ------------------------------------------------------------------ veículos (mala direta)
/** Valores de um veículo com o cliente dele (veículo sem cliente: os campos do cliente em branco). */
function valoresVeiculo(r, emp = {}) {
	return {
		'veiculo.codigo': String(r.CODIGO), 'veiculo.placa': limpo(r.PLACA), 'veiculo.modelo': limpo(r.MODELO), 'veiculo.marca': limpo(r.MARCA), 'veiculo.ano': limpo(r.ANO),
		'veiculo.combustivel': limpo(r.COMBUSTIVEL), 'veiculo.frota': limpo(r.FROTA),
		...pessoa('cliente', r),
		...empresa(emp),
	};
}

/** Veículos da mala direta. */
async function veiculos(req, ids, { filial } = {}) {
	if (!ids.length) return [];
	const malaDireta = require('../mala_direta/veiculos');
	const [emp, linhas] = await Promise.all([empresaDaMalaDireta(req, filial), malaDireta.linhasDaEtiqueta(ids)]);
	return linhas.map((r) => ({
		id: Number(r.CODIGO), filial: emp.FILIAL, volumes: 0, itens: [], rotulo: `Veículo ${limpo(r.PLACA) || r.CODIGO}`, valores: { ...valoresVeiculo(r, emp), _filial: emp.FILIAL },
	}));
}

/** Logo da empresa (LOGOMARCA ou, na falta, LOGONFE) como PNG para o PDF; null sem logo. */
async function logoEmpresa(filial) {
	const [linha] = await consultar(`SELECT LOGOMARCA, LOGONFE FROM ${PRI()}.empresas WHERE FILIAL = :filial LIMIT 1`, { filial: Number(filial) || 0 });
	const bruto = linha && (linha.LOGOMARCA && linha.LOGOMARCA.length ? linha.LOGOMARCA : linha.LOGONFE);
	if (!bruto || !bruto.length) return null;
	try {
		const sharp = require('sharp');
		return await sharp(Buffer.isBuffer(bruto) ? bruto : Buffer.from(bruto)).png().toBuffer();
	} catch (e) {
		return null; // BMP antigo ou imagem inválida: a etiqueta sai sem a logo
	}
}

module.exports = {
	pedidos, notas, caixas, enderecos, clientes, produtos, grades, seriesLotes, veiculos, logoEmpresa,
	// usadas pela mala direta de pedidos
	lerPedidos, lerItensPedido, lerCaracteristicasPedido, caracteristicasDoItem,
	// peças de leitura usadas por services/etiquetas/dados_operacionais.js
	consultar, juntar, cidadeUf, enderecoCompleto, empresa, pessoa, entrega, casasDe, dt, EMPRESA_COLUNAS, clienteColunas,
	// puras (testes)
	valoresEndereco, valoresCliente, valoresProduto, valoresGrade, valoresSerieLote, valoresVeiculo, empresaDaMalaDireta, limpo, numero, quantidade, valoresVolumeCotacao, chaveFormatada, numeroNota, geral, extras, valoresPedido, valoresItemPedido, valoresNota, valoresItemNota, dataHoraXml, enderecoCompleto,
};
