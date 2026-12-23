const { QueryTypes } = require('sequelize');
const db_principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { textoBanco } = require('../../../utils/texto_banco');

/*
 * Modelos de documentos: o restante das variáveis da impressão de vendas do SAX desktop
 * (VENDAS/controller/uFuncoesImpressaoOrcamento.pas, FuncaoImprimirOrca, e _Shared/uOrcamentoUtils.pas) que o
 * provedor de venda (venda.js) completa depois de montar o documento:
 *
 *   cliente (local de trabalho, cargo, rede/grupo, e-mail fiscal), veículo do documento (cad_veic), endereço e ativação
 *   do vendedor, vendedores do documento (vend_orca, »»[VEND]), endereço do usuário, campos do orçamento (tabela, hora
 *   prevista, pesos, volumes, bases e tributos, solicitante, responsável pela coleta...), por produto (unidades 1/2/3 e
 *   de menor fator, custos, preço de tabela, ICMS, garantia, lotes/séries, referências, peso, ambiente, editora...),
 *   composição de cada produto (comp_orca, »»[COMP]) e subprodutos (»»[SUBP]), grades (unidades, menor fator, itens da
 *   grade), serviços (marca, modelo, tipo, garantia), parcelas de serviço (»»[PARCS]) e as séries de posição fixa
 *   (classificações fiscais, parcelas e parcelas de serviço).
 *
 *   carregar(codigo, v, opcoes)       consultas; cada parte isolada (a falha de uma não derruba o documento) e só com
 *                                     as colunas que existem no banco do cliente
 *   montar(dados, bruto, v, opcoes)   completa o objeto do documento a partir do resultado das consultas (puro)
 *   tardios(dados, ctx, texto)        foto e estoque real dos produtos, só quando o modelo usa (pesados)
 *   exemplo(tipo)                     dados de exemplo para a prévia sem registro
 *
 * Diferenças com o desktop: o "% de incidência" e a opção "imprimir totais" da tela de impressão não existem aqui
 * (os valores saem cheios); a unidade de menor fator é a do menor fator (o desktop pegava a sigla de outra unidade);
 * "garantia até" sai vazia quando o produto não tem garantia; o último custo da composição (»K8) sai preenchido.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const n = (v) => Number(v) || 0;
const t = (v) => String(v === undefined || v === null ? '' : v).replace(/\0/g, '').trim();
const arred = (v, casas = 2) => { const f = 10 ** casas; return Math.round(n(v) * f) / f; };
const juntar = (partes, sep = ', ') => partes.map(t).filter(Boolean).join(sep);
const telefoneValido = (v) => (/^[\s()0-]*$/.test(t(v)) ? '' : t(v));
const codigo = (v) => (n(v) ? String(n(v)) : '');
const seguro = (rotulo, promessa, padrao = []) => promessa.catch((e) => { console.error(`Modelos de documentos: ${rotulo}`, e.message); return padrao; });
const qtdTexto = (v) => n(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 });

function dataValida(v) {
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
	const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
	return m && m[1] > '1900' ? `${m[1]}-${m[2]}-${m[3]}` : '';
}

/** Soma meses como o IncMonth do Delphi (31/01 + 1 mês = último dia de fevereiro). */
function somarMeses(data, meses) {
	const d = dataValida(data);
	if (!d) return '';
	const [a, m, dia] = d.split('-').map(Number);
	const total = m - 1 + Math.trunc(n(meses));
	const ano = a + Math.floor(total / 12);
	const mes = ((total % 12) + 12) % 12;
	const ultimo = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
	return `${ano}-${String(mes + 1).padStart(2, '0')}-${String(Math.min(dia, ultimo)).padStart(2, '0')}`;
}

/** Dias de hoje até o vencimento (0 se já venceu), como »E16/»E10 do desktop. */
function diasAteVencimento(vencimento, hoje) {
	const d = dataValida(vencimento);
	if (!d || !hoje) return '';
	return Math.max(Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${hoje}T00:00:00Z`)) / 86400000), 0);
}

// Colunas de cada tabela neste banco (nem todo cliente tem todas), lidas uma vez por empresa
const cacheColunas = bancoEmpresa.porEmpresa(() => new Map());
function colunas(banco, tabela) {
	const cache = cacheColunas();
	const chave = `${banco}.${tabela}`;
	if (!cache.has(chave)) {
		cache.set(chave, consultar(`SHOW COLUMNS FROM ${P()}_${banco}.${tabela}`)
			.then((r) => new Set(r.map((c) => String(c.Field).toUpperCase())))
			.catch(() => { cache.delete(chave); return new Set(); }));
	}
	return cache.get(chave);
}
/** A expressão (ou NULL, quando a coluna não existe neste banco) com o apelido. */
const col = (existentes, coluna, expr, apelido) => `${existentes.has(coluna) ? expr : 'NULL'} ${apelido}`;

// ------------------------------------------------------------------------------------------------- consultas

const CAMPOS_VENDEDOR = (cv, a) => [
	`${a}.CODIGO codigo`, `TRIM(${a}.NOME) nome`, `TRIM(${a}.APELIDO) apelido`, col(cv, 'ENDERECO', `TRIM(${a}.ENDERECO)`, 'endereco'),
	col(cv, 'NUMERO', `TRIM(${a}.NUMERO)`, 'numero'), col(cv, 'COMPLEMENTO', `TRIM(${a}.COMPLEMENTO)`, 'complemento'), col(cv, 'BAIRRO', `TRIM(${a}.BAIRRO)`, 'bairro'),
	col(cv, 'CEP', `TRIM(${a}.CEP)`, 'cep'), col(cv, 'CIDADE', `TRIM(${a}.CIDADE)`, 'cidade'), col(cv, 'ESTADO', `TRIM(${a}.ESTADO)`, 'uf'),
	col(cv, 'TELEFONE', `TRIM(${a}.TELEFONE)`, 'telefone'), col(cv, 'CELULAR', `TRIM(${a}.CELULAR)`, 'celular'), col(cv, 'EMAIL', `TRIM(${a}.EMAIL)`, 'email'),
	col(cv, 'DATA_ATIVACAO', `DATE_FORMAT(${a}.DATA_ATIVACAO, '%Y-%m-%d')`, 'data_ativacao'),
].join(', ');

/** Consultas do documento (cad_orca e partes). Devolve o "bruto" para montar(). */
async function carregar(codigo, v, { usuario = 0 } = {}) {
	const pub = `${P()}_publico`;
	const pri = `${P()}_principal`;
	const [co, po, cp, cc, cv, emp] = await Promise.all([
		colunas('principal', 'cad_orca'), colunas('principal', 'pro_orca'), colunas('publico', 'cad_prod'), colunas('publico', 'cad_clie'),
		colunas('publico', 'cad_vend'), colunas('principal', 'empresas'),
	]);
	const [orca = {}] = await seguro('campos do documento', consultar(`SELECT c.CODIGO codigo, c.SETOR setor, c.CLIENTE cliente, c.VENDEDOR vendedor, c.FILIAL filial,
		${col(co, 'VEICULO', 'c.VEICULO', 'veiculo')}, ${col(co, 'QUILOMETRAGEM_ATUAL', 'c.QUILOMETRAGEM_ATUAL', 'quilometragem')},
		${col(co, 'HORA_PREVISAO', "TIME_FORMAT(c.HORA_PREVISAO, '%H:%i')", 'hora_previsao')}, ${col(co, 'TABELA', 'TRIM(c.TABELA)', 'tabela')},
		${col(co, 'TABELA_PRECO_ID', 'c.TABELA_PRECO_ID', 'tabela_preco_codigo')}, ${col(co, 'COMPLEMENTO', 'TRIM(c.COMPLEMENTO)', 'dados_complementares')},
		${col(co, 'PLACA_VEICULO', 'TRIM(c.PLACA_VEICULO)', 'placa_veiculo')}, ${col(co, 'ESTADO_VEICULO', 'TRIM(c.ESTADO_VEICULO)', 'uf_veiculo')},
		${col(co, 'NUMERO', 'TRIM(c.NUMERO)', 'numero_veiculo')}, ${col(co, 'PESO_BRUTO', 'c.PESO_BRUTO', 'peso_bruto')}, ${col(co, 'PESO_LIQUIDO', 'c.PESO_LIQUIDO', 'peso_liquido')},
		${col(co, 'BASE_IPI', 'c.BASE_IPI', 'base_ipi')}, ${col(co, 'BASE_ICMS_SUB', 'c.BASE_ICMS_SUB', 'base_icms_st')}, ${col(co, 'VALOR_ICMS_REC', 'c.VALOR_ICMS_REC', 'icms_recolhido')},
		${col(co, 'IRRF', 'c.IRRF', 'irrf')}, ${col(co, 'INSS', 'c.INSS', 'inss')}, ${col(co, 'PRAZO_MEDIO', 'c.PRAZO_MEDIO', 'prazo_medio')},
		${col(co, 'CONTRATO_SOLICITANTE', 'TRIM(c.CONTRATO_SOLICITANTE)', 'contrato_solicitante')},
		${col(co, 'ORDEM_SERVICO_SOLICITANTE', 'TRIM(c.ORDEM_SERVICO_SOLICITANTE)', 'os_solicitante')},
		${col(co, 'EMPENHO_SOLICITANTE_PRODUTO', 'TRIM(c.EMPENHO_SOLICITANTE_PRODUTO)', 'empenho_produto')},
		${col(co, 'EMPENHO_SOLICITANTE_SERVICO', 'TRIM(c.EMPENHO_SOLICITANTE_SERVICO)', 'empenho_servico')},
		${col(co, 'QUANTIDADE', 'c.QUANTIDADE', 'volumes')}, ${col(co, 'ESPECIE', 'TRIM(c.ESPECIE)', 'especie')}, ${col(co, 'METROS_CUBICOS', 'c.METROS_CUBICOS', 'metros_cubicos')},
		${col(co, 'STATUS', 'c.STATUS', 'status')}, ${col(co, 'CARACTERISTICA_PESO', 'c.CARACTERISTICA_PESO', 'caracteristica_peso')},
		${col(co, 'CARACTERISTICA_VOLUME', 'c.CARACTERISTICA_VOLUME', 'caracteristica_volume')}, ${col(co, 'RESP_COLETA', 'c.RESP_COLETA', 'resp_coleta')},
		${col(co, 'TOTAL_SERVICOS', 'c.TOTAL_SERVICOS', 'total_servicos')}
		FROM ${pri}.cad_orca c WHERE c.CODIGO = :c`, { c: codigo }), [{}]);
	const cliente = n(orca.cliente || v.cliente_codigo);
	const setor = n(orca.setor);
	const filial = n(orca.filial || v.filial);
	const um = async (rotulo, sql, rep) => (await seguro(rotulo, consultar(sql, rep), [{}]))[0] || {};

	const [cli, veiculo, tabelaPreco, respColeta, caracPeso, caracVolume, empresa, vendedores, pessoas, itens, grades, servicos, parcelasServico, classificacoes,
		composicao, caracOrca, lotes, contrLote, referencias, itensGrade] = await Promise.all([
		um('cliente', `SELECT ${col(cc, 'LOCAL_TRABALHO', 'TRIM(c.LOCAL_TRABALHO)', 'local_trabalho')}, ${col(cc, 'CARGO', 'TRIM(c.CARGO)', 'cargo')},
			${col(cc, 'REDE_GRUPO', 'c.REDE_GRUPO', 'rede_codigo')}, ${col(cc, 'EMAIL_FISCAL', 'TRIM(c.EMAIL_FISCAL)', 'email_fiscal')},
			${cc.has('REDE_GRUPO') ? `(SELECT TRIM(r.NOME) FROM ${pub}.redes_grupos r WHERE r.CODIGO = c.REDE_GRUPO AND c.REDE_GRUPO > 0 LIMIT 1)` : 'NULL'} rede_nome
			FROM ${pub}.cad_clie c WHERE c.CODIGO = :c`, { c: cliente }),
		n(orca.veiculo) ? um('veículo', `SELECT TRIM(v.PLACA) placa, TRIM(v.ANO) ano, TRIM(v.COMBUSTIVEL) combustivel, TRIM(v.FROTA) frota,
			TRIM(mo.DESCRICAO) modelo, TRIM(ma.DESCRICAO) marca FROM ${pub}.cad_veic v
			LEFT JOIN ${pub}.cad_mode mo ON mo.CODIGO = v.MODELO LEFT JOIN ${pub}.cad_marc ma ON ma.CODIGO = v.MARCA WHERE v.CODIGO = :v`, { v: n(orca.veiculo) }) : {},
		n(orca.tabela_preco_codigo) ? um('tabela de preço', `SELECT TRIM(DESCRICAO) descricao FROM ${pub}.tab_precos WHERE CODIGO = :t`, { t: n(orca.tabela_preco_codigo) }) : {},
		n(orca.resp_coleta) ? um('responsável pela coleta', `SELECT TRIM(NOME) nome FROM ${pub}.cad_vend WHERE CODIGO = :r`, { r: n(orca.resp_coleta) }) : {},
		n(orca.caracteristica_peso) ? um('característica do peso', `SELECT TRIM(DESCRICAO) descricao FROM ${pub}.caracteristicas WHERE CODIGO = :c AND UTILIZADA_CALCULO_PESO = 'S'`, { c: n(orca.caracteristica_peso) }) : {},
		n(orca.caracteristica_volume) ? um('característica do volume', `SELECT TRIM(DESCRICAO) descricao FROM ${pub}.caracteristicas WHERE CODIGO = :c AND UTILIZADA_CALCULO_VOLUME = 'S'`, { c: n(orca.caracteristica_volume) }) : {},
		um('empresa', `SELECT ${col(emp, 'GARANTIA', 'TRIM(GARANTIA)', 'garantia')}, ${col(emp, 'OBSERVACOES', 'CONVERT(OBSERVACOES USING utf8)', 'observacoes')},
			${col(emp, 'MENS_TEC', 'MENS_TEC', 'mens_tec')}, ${col(emp, 'DECIMAL_PROD_QTDE_VENDAS', 'DECIMAL_PROD_QTDE_VENDAS', 'decimais_quantidade')},
			${col(emp, 'DECIMAL_PROD_UNIT_VENDAS', 'DECIMAL_PROD_UNIT_VENDAS', 'decimais_unitario')} FROM ${pri}.empresas WHERE FILIAL = :f`, { f: filial }),
		seguro('vendedores', consultar(`SELECT ${CAMPOS_VENDEDOR(cv, 'cv')} FROM ${pri}.vend_orca vo JOIN ${pub}.cad_vend cv ON cv.CODIGO = vo.VENDEDOR
			WHERE vo.ORCAMENTO = :c ORDER BY vo.SEQ`, { c: codigo })),
		seguro('vendedor e usuário', consultar(`SELECT ${CAMPOS_VENDEDOR(cv, 'cv')} FROM ${pub}.cad_vend cv WHERE cv.CODIGO IN (:lista)`,
			{ lista: [n(orca.vendedor || v.vendedor_codigo), n(usuario)].filter(Boolean).concat([-1]) })),
		seguro('produtos', consultar(`SELECT o.SEQUENCIA sequencia, o.PRODUTO produto, o.QUANTIDADE quantidade, o.FATOR_QTDE fator, o.UNITARIO unitario,
			o.DESCONTO desconto, ${col(po, 'ITEM_UNID', 'o.ITEM_UNID', 'item_unid')}, ${col(po, 'QTDE_SEPARADA', 'o.QTDE_SEPARADA', 'qtde_separada')},
			${col(po, 'QTDE_MOV', 'o.QTDE_MOV', 'qtde_mov')}, ${col(po, 'QTDE_FATURADA', 'o.QTDE_FATURADA', 'qtde_faturada')},
			${col(po, 'CUSTO_MEDIO', 'o.CUSTO_MEDIO', 'custo_medio')}, ${col(po, 'ULT_CUSTO', 'o.ULT_CUSTO', 'ultimo_custo')},
			${col(po, 'PRECO_TABELA', 'o.PRECO_TABELA', 'preco_tabela')}, ${col(po, 'PESO', 'o.PESO', 'peso_item')}, ${col(po, 'VOLUMES', 'o.VOLUMES', 'volumes')},
			${col(po, 'BASE_ICMS', 'o.BASE_ICMS', 'base_icms')}, ${col(po, 'VALOR_ICMS', 'o.VALOR_ICMS', 'icms')}, ${col(po, 'ALIQ_ICMS', 'o.ALIQ_ICMS', 'aliquota_icms')},
			${col(po, 'ALIQ_SUBST', 'o.ALIQ_SUBST', 'aliquota_st')}, ${col(po, 'DATA_PREVISTA_ENTREGA', "DATE_FORMAT(o.DATA_PREVISTA_ENTREGA, '%Y-%m-%d')", 'data_prevista')},
			${col(po, 'LIG_PROD_REFERENCIA', 'o.LIG_PROD_REFERENCIA', 'lig_referencia')},
			${col(po, 'QTDE_CARACTERISTICA_VOLUME_PROD', 'o.QTDE_CARACTERISTICA_VOLUME_PROD', 'qtde_carac_volume')},
			${po.has('AMBIENTE') ? `(SELECT TRIM(a.DESCRICAO) FROM ${pub}.ambientes a WHERE a.CODIGO = o.AMBIENTE AND o.AMBIENTE > 0 LIMIT 1)` : 'NULL'} ambiente,
			${col(cp, 'DESCR_REDUZ', 'TRIM(p.DESCR_REDUZ)', 'descricao_reduzida')}, ${col(cp, 'APLICACAO', 'CONVERT(p.APLICACAO USING utf8)', 'aplicacao')},
			${col(cp, 'MSG_PRODUTO', 'CONVERT(p.MSG_PRODUTO USING utf8)', 'mensagem')}, ${col(cp, 'GARANTIA', 'p.GARANTIA', 'garantia')},
			${col(cp, 'PESO', 'p.PESO', 'peso_produto')}, ${col(cp, 'CONTR_LOTE_SERIE', 'p.CONTR_LOTE_SERIE', 'controla_lote')},
			${col(cp, 'CLASS_FISCAL', 'IF(p.CLASS_FISCAL > 0, p.CLASS_FISCAL, NULL)', 'classificacao_codigo')}, p.CODIGO cadastro,
			(SELECT TRIM(pc.CODIGO) FROM ${pub}.prod_clie pc WHERE pc.PRODUTO = o.PRODUTO AND pc.CLIENTE = :cliente LIMIT 1) codigo_cliente,
			(SELECT TRIM(pc.DESCRICAO) FROM ${pub}.prod_clie pc WHERE pc.PRODUTO = o.PRODUTO AND pc.CLIENTE = :cliente LIMIT 1) descricao_cliente,
			(SELECT TRIM(ps.LOCAL_PRODUTO) FROM ${pri}.prod_setor ps WHERE ps.PRODUTO = o.PRODUTO AND ps.SETOR = :setor LIMIT 1) local
			FROM ${pri}.pro_orca o LEFT JOIN ${pub}.cad_prod p ON p.CODIGO = o.PRODUTO WHERE o.ORCAMENTO = :c ORDER BY o.SEQUENCIA`, { c: codigo, cliente, setor })),
		seguro('grades', consultar(`SELECT o.SEQUENCIA sequencia, o.GRADE grade, o.QUANTIDADE quantidade, o.FATOR_QTDE fator, o.UNITARIO unitario, o.ITEM_UNID item_unid,
			TRIM(g.LOCAL_PRODUTO) local, IF(g.CLASS_FISCAL > 0, g.CLASS_FISCAL, NULL) classificacao_codigo
			FROM ${pri}.grad_orca o LEFT JOIN ${pub}.grades g ON g.CODIGO = o.GRADE WHERE o.ORCAMENTO = :c ORDER BY o.SEQUENCIA`, { c: codigo })),
		seguro('serviços', consultar(`SELECT s.SEQUENCIA sequencia, cs.GARANTIA garantia, TRIM(cs.OUTRO_COD) outro_codigo, TRIM(mo.DESCRICAO) modelo,
			TRIM(ma.DESCRICAO) marca, TRIM(ts.DESCRICAO) tipo FROM ${pri}.ser_orca s LEFT JOIN ${pub}.cad_serv cs ON cs.CODIGO = s.SERVICO
			LEFT JOIN ${pub}.cad_mode mo ON mo.CODIGO = cs.MODELO AND cs.MODELO > 0 LEFT JOIN ${pub}.cad_marc ma ON ma.CODIGO = cs.MARCA AND cs.MARCA > 0
			LEFT JOIN ${pub}.tipos_serv ts ON ts.CODIGO = cs.TIPO_SERV AND cs.TIPO_SERV > 0 WHERE s.ORCAMENTO = :c`, { c: codigo })),
		seguro('parcelas de serviço', consultar(`SELECT p.PARCELA numero, p.VALOR valor, DATE_FORMAT(p.DATA_VENCIMENTO, '%Y-%m-%d') vencimento, TRIM(t.NOME) tipo_recebimento
			FROM ${pri}.parcela_servico_orcamento p LEFT JOIN ${P()}_financeiro.tip_rece t ON t.CODIGO = p.TIPO_RECEBIMENTO_ID
			WHERE p.ORCAMENTO_ID = :c ORDER BY p.PARCELA`, { c: codigo })),
		seguro('classificações fiscais', consultar(`SELECT cf.CODIGO codigo, TRIM(cf.NCM) ncm, TRIM(cf.DESCRICAO) descricao FROM ${pri}.pro_orca o
			JOIN ${pub}.cad_prod p ON p.CODIGO = o.PRODUTO JOIN ${pub}.class_fiscal cf ON cf.CODIGO = p.CLASS_FISCAL
			WHERE o.ORCAMENTO = :c AND p.CLASS_FISCAL > 0 GROUP BY cf.CODIGO, cf.NCM, cf.DESCRICAO ORDER BY cf.CODIGO`, { c: codigo })),
		seguro('composição', consultar(`SELECT co.SEQUENCIA item, co.SEQ seq, co.SUBPRODUTO codigo, co.QUANTIDADE quantidade, ${CAMPOS_SUBPRODUTO(cp)}
			FROM ${pri}.comp_orca co LEFT JOIN ${pub}.cad_prod p ON p.CODIGO = co.SUBPRODUTO WHERE co.ORCAMENTO = :c ORDER BY co.SEQUENCIA, co.SEQ`, { c: codigo })),
		seguro('características dos produtos', consultar(`SELECT SEQUENCIA sequencia, VALOR valor FROM ${pri}.carac_orca WHERE ORCAMENTO = :c`, { c: codigo })),
		seguro('lotes/séries', consultar(`SELECT lso.SEQUENCIA sequencia, TRIM(ls.LOTE) lote, TRIM(ls.SERIE) serie FROM ${pri}.lotes_series_orca lso
			LEFT JOIN ${pub}.lotes_series ls ON ls.CODIGO = lso.LOTE_SERIE WHERE lso.ORCAMENTO = :c ORDER BY lso.SEQUENCIA, lso.LOTE_SERIE`, { c: codigo })),
		um('controle de lote/série', `SELECT TRIM(CONTR_LOTE_SERIE) contr_lote_serie FROM ${pri}.parametros WHERE CODIGO = 1`),
		seguro('referências', consultar(`SELECT ro.SEQUENCIA sequencia, TRIM(cpr.REFERENCIA) referencia, TRIM(r.DESCRICAO) descricao FROM ${pri}.ref_orca ro
			JOIN ${pub}.cad_prod_referencia cpr ON cpr.COD_PROD_REFERENCIA = ro.LIG_PROD_REFERENCIA
			LEFT JOIN ${pub}.referencia r ON r.COD_REFERENCIA = cpr.LIG_COD_REFERENCIA WHERE ro.ORCAMENTO = :c ORDER BY ro.SEQUENCIA, cpr.REFERENCIA`, { c: codigo })),
		seguro('itens das grades', consultar(`SELECT o.GRADE grade, o.QUANTIDADE quantidade,
			(SELECT GROUP_CONCAT(TRIM(ig.VALOR) ORDER BY cg.DESCRICAO SEPARATOR '/') FROM ${pub}.itens_grade ig LEFT JOIN ${pub}.carac_grade cg ON cg.CODIGO = ig.CARAC
				WHERE ig.PRODUTO = o.PRODUTO AND TRIM(ig.VALOR) <> '') coluna
			FROM ${pri}.pro_orca o WHERE o.ORCAMENTO = :c AND o.GRADE > 0`, { c: codigo })),
	]);

	const produtos = [...new Set(itens.map((i) => n(i.produto)).filter(Boolean))];
	const codigosGrade = [...new Set(grades.map((g) => n(g.grade)).filter(Boolean))];
	const classif = [...new Set(grades.map((g) => n(g.classificacao_codigo)).concat(itens.map((i) => n(i.classificacao_codigo))).filter(Boolean))];
	// Itens sem composição gravada: no orçamento, a composição padrão do produto (com_prod) × quantidade
	const semComposicao = itens.filter((i) => !composicao.some((c) => n(c.item) === n(i.sequencia))).map((i) => n(i.produto)).filter(Boolean);
	const [unidades, unidadesGrade, classificacoesCodigo, divisao, refProduto, editora, composicaoPadrao] = await Promise.all([
		produtos.length ? seguro('unidades', consultar(`SELECT u.PRODUTO produto, u.ITEM item, TRIM(u.SIGLA) sigla, u.FATOR_QTDE fator,
			IF(TRIM(u.DESCRICAO) <> '', TRIM(u.DESCRICAO), TRIM(cu.DESCRICAO)) descricao FROM ${pub}.unid_prod u
			LEFT JOIN ${pub}.cad_unid cu ON cu.CODIGO = u.CODUNID WHERE u.PRODUTO IN (:lista) ORDER BY u.PRODUTO, u.ITEM`, { lista: produtos })) : [],
		codigosGrade.length ? seguro('unidades das grades', consultar(`SELECT GRADE grade, ITEM item, TRIM(SIGLA) sigla, FATOR_QTDE fator, TRIM(DESCRICAO) descricao
			FROM ${pub}.unid_grade WHERE GRADE IN (:lista) ORDER BY GRADE, ITEM`, { lista: codigosGrade })) : [],
		classif.length ? seguro('classificações', consultar(`SELECT CODIGO codigo, TRIM(NCM) ncm FROM ${pub}.class_fiscal WHERE CODIGO IN (:lista)`, { lista: classif })) : [],
		produtos.length ? seguro('característica de divisão', consultar(`SELECT cp.PRODUTO produto, cp.VALOR valor FROM ${pri}.parametros pp
			JOIN ${pub}.carac_prod cp ON cp.CARAC = pp.CARACTERISTICA_DIVISAO_ID WHERE pp.CODIGO = 1 AND cp.PRODUTO IN (:lista)`, { lista: produtos })) : [],
		produtos.length ? seguro('referência do produto', consultar(`SELECT cpr.LIG_COD_PRODUTO produto, cpr.COD_PROD_REFERENCIA codigo, TRIM(cpr.REFERENCIA) referencia,
			TRIM(r.DESCRICAO) descricao FROM ${pub}.cad_prod_referencia cpr LEFT JOIN ${pub}.referencia r ON r.COD_REFERENCIA = cpr.LIG_COD_REFERENCIA
			WHERE cpr.LIG_COD_PRODUTO IN (:lista) ORDER BY cpr.LIG_COD_PRODUTO, cpr.COD_PROD_REFERENCIA`, { lista: produtos })) : [],
		produtos.length ? seguro('edição (editora)', consultar(`SELECT ee.id produto, ee.nroEdicao numero, ee.mesano mes_ano, ee.volume volume, ee.status status,
			ee.dataLancamento lancamento, ee.dataLiberacao liberacao, ee.dataFechado fechamento, ee.id_periodico periodico_codigo, TRIM(ep.nomePeriodico) periodico
			FROM ${pri}.editora_edicao ee LEFT JOIN ${pri}.editora_periodico ep ON ep.id = ee.id_periodico WHERE ee.id IN (:lista)`, { lista: produtos })) : [],
		semComposicao.length ? seguro('composição padrão', consultar(`SELECT co.PRODUTO produto, co.SEQ seq, co.SUBPRODUTO codigo, co.QUANTIDADE quantidade, ${CAMPOS_SUBPRODUTO(cp)}
			FROM ${pub}.com_prod co LEFT JOIN ${pub}.cad_prod p ON p.CODIGO = co.SUBPRODUTO WHERE co.PRODUTO IN (:lista) ORDER BY co.PRODUTO, co.SEQ`, { lista: semComposicao })) : [],
	]);
	const pessoa = (c) => pessoas.find((x) => n(x.codigo) === n(c)) || {};
	return {
		orca, cliente: cli, veiculo, tabelaPreco, respColeta, caracPeso, caracVolume, empresa, vendedores,
		vendedor: pessoa(orca.vendedor || v.vendedor_codigo), usuario: pessoa(usuario),
		itens, unidades, caracOrca, divisao, lotes, contrLote: contrLote.contr_lote_serie, referencias, refProduto, editora, classificacoesCodigo,
		composicao, composicaoPadrao, grades, unidadesGrade, itensGrade, servicos, parcelasServico, classificacoes,
		contexto: { codigo, setor, filial, produtos },
	};
}

/** Campos do subproduto (cad_prod e a unidade de fator 1), como a composição do desktop (»U7–»X8). */
function CAMPOS_SUBPRODUTO(cp) {
	const pub = `${P()}_publico`;
	return [
		col(cp, 'NUM_FABRICANTE', 'TRIM(p.NUM_FABRICANTE)', 'codigo_barras'), col(cp, 'NUM_ORIGINAL', 'TRIM(p.NUM_ORIGINAL)', 'identificacao_1'),
		'TRIM(p.DESCRICAO) descricao', col(cp, 'DESCR_REDUZ', 'TRIM(p.DESCR_REDUZ)', 'descricao_reduzida'),
		col(cp, 'APLICACAO', 'CONVERT(p.APLICACAO USING utf8)', 'aplicacao'), col(cp, 'MSG_PRODUTO', 'CONVERT(p.MSG_PRODUTO USING utf8)', 'mensagem'),
		col(cp, 'CUSTO_MEDIO', 'p.CUSTO_MEDIO', 'custo_medio'), col(cp, 'ULT_CUSTO', 'p.ULT_CUSTO', 'ultimo_custo'), col(cp, 'GARANTIA', 'p.GARANTIA', 'garantia'),
		`(SELECT TRIM(u.SIGLA) FROM ${pub}.unid_prod u WHERE u.PRODUTO = p.CODIGO AND ROUND(u.FATOR_VAL, 6) = 1 AND ROUND(u.FATOR_QTDE, 6) = 1 ORDER BY u.ITEM LIMIT 1) unidade`,
	].join(', ');
}

// -------------------------------------------------------------------------------------------------- montagem

/** Unidades 1, 2 e 3, a do item e a de menor fator, a partir das linhas de unid_prod/unid_grade da chave. */
function unidadesDe(lista, itemUnid) {
	const porItem = new Map(lista.map((u) => [n(u.item), u]));
	const menor = lista.filter((u) => n(u.fator) > 0).sort((a, b) => n(a.fator) - n(b.fator) || n(a.item) - n(b.item))[0] || null;
	return { u: [porItem.get(1), porItem.get(2), porItem.get(3)], doItem: porItem.get(n(itemUnid)) || null, menor };
}

/** Quantidade/unitário em cada unidade (1, 2, 3 e a de menor fator), como »V0–»V2, »À0–»À2, »P1/»P2, »U6/»T9. */
function camposDeUnidade(linha, uni, { decQ = 4, decU = 4 } = {}) {
	const quantidade = n(linha.quantidade);
	const fator = n(linha.fator) || 1;
	const unitario = n(linha.unitario);
	const r = {};
	uni.u.forEach((u, k) => {
		const i = k + 1;
		r[`unidade_${i}`] = t(u && u.sigla);
		r[`descricao_unidade_${i}`] = t(u && u.descricao);
		r[`quantidade_${i}`] = u && n(u.fator) ? arred((quantidade * fator) / n(u.fator), 4) : '';
		r[`unitario_${i}`] = u && n(u.fator) ? arred((unitario / fator) * n(u.fator), 4) : '';
	});
	r.descricao_unidade = t(uni.doItem && uni.doItem.descricao);
	r.unidade_menor = t(uni.menor && uni.menor.sigla);
	r.descricao_unidade_menor = t(uni.menor && uni.menor.descricao);
	r.quantidade_menor = uni.menor ? arred((quantidade * fator) / n(uni.menor.fator), decQ) : '';
	r.unitario_menor = uni.menor ? arred((unitario / fator) * n(uni.menor.fator), decU) : '';
	return r;
}

/** Linha de composição/subproduto (»U7–»X8; »K8/»L8 = último custo). */
function linhaSubproduto(c, k, baseGarantia) {
	const quantidade = n(c.quantidade);
	return {
		sequencia: n(c.seq) || k + 1, codigo: codigo(c.codigo), codigo_barras: t(c.codigo_barras), identificacao_1: t(c.identificacao_1), descricao: t(c.descricao),
		descricao_reduzida: t(c.descricao_reduzida), aplicacao: t(c.aplicacao), mensagem: t(c.mensagem), unidade: t(c.unidade), quantidade,
		custo_medio: n(c.custo_medio), ultimo_custo: n(c.ultimo_custo), custo_medio_total: arred(n(c.custo_medio) * quantidade), ultimo_custo_total: arred(n(c.ultimo_custo) * quantidade),
		garantia_meses: n(c.garantia) || '', garantia_ate: n(c.garantia) ? somarMeses(baseGarantia, c.garantia) : '',
	};
}

/** Séries de posição fixa: { p01_campo: valor, ... } para `quantas` posições (vazias quando faltam linhas). */
function fixas(lista, quantas, prefixo, campos) {
	const r = {};
	for (let k = 0; k < quantas; k++) {
		const linha = lista[k] || {};
		for (const c of campos) r[`${prefixo}${String(k + 1).padStart(2, '0')}_${c}`] = linha[c] ?? '';
	}
	return r;
}

/**
 * Completa o objeto do documento (montado por venda.montarDados) com o resultado de carregar() ou de exemplo().
 * opcoes.tipoWeb decide a data base da garantia (pedido: data do pedido; os demais: data de cadastro, como o desktop).
 */
function montar(dados, b = {}, v = {}, { tipoWeb = '', hoje = '' } = {}) {
	const o = b.orca || {};
	const emp = b.empresa || {};
	const decQ = n(emp.decimais_quantidade) || 4;
	const decU = n(emp.decimais_unitario) || 4;
	const baseGarantia = tipoWeb === 'pedido_venda' && v.data_pedido ? v.data_pedido : v.data_cadastro;
	const pessoa = (p = {}) => ({
		endereco: juntar([juntar([p.endereco, p.numero]), p.complemento], ' - '), bairro: t(p.bairro), cidade: t(p.cidade), uf: t(p.uf), cep: t(p.cep),
	});

	Object.assign(dados.cliente, {
		email_fiscal: t(b.cliente && b.cliente.email_fiscal), local_trabalho: t(b.cliente && b.cliente.local_trabalho), cargo: t(b.cliente && b.cliente.cargo),
		rede_codigo: codigo(b.cliente && b.cliente.rede_codigo), rede_nome: t(b.cliente && b.cliente.rede_nome),
	});
	const ve = b.veiculo || {};
	dados.veiculo = {
		placa: t(ve.placa), marca: t(ve.marca), modelo: t(ve.modelo), ano: t(ve.ano), combustivel: t(ve.combustivel),
		quilometragem: n(o.quilometragem) || '', frota: t(ve.frota),
	};
	Object.assign(dados.vendedor, pessoa(b.vendedor), { data_ativacao: dataValida(b.vendedor && b.vendedor.data_ativacao) });
	dados.vendedores = (b.vendedores || []).map((p) => ({
		codigo: codigo(p.codigo), nome: t(p.nome), apelido: t(p.apelido), ...pessoa(p), telefone: telefoneValido(p.telefone), celular: telefoneValido(p.celular),
		email: t(p.email), data_ativacao: dataValida(p.data_ativacao),
	}));
	const u = b.usuario || {};
	Object.assign(dados.usuario, { codigo: codigo(u.codigo), ...pessoa(u), telefone: telefoneValido(u.telefone), celular: telefoneValido(u.celular) });

	// Produtos
	const unidadesPorProduto = new Map();
	for (const x of b.unidades || []) {
		if (!unidadesPorProduto.has(n(x.produto))) unidadesPorProduto.set(n(x.produto), []);
		unidadesPorProduto.get(n(x.produto)).push(x);
	}
	const ncm = new Map((b.classificacoesCodigo || []).map((c) => [n(c.codigo), t(c.ncm)]));
	const caracPorItem = new Map();
	for (const c of b.caracOrca || []) caracPorItem.set(n(c.sequencia), (caracPorItem.get(n(c.sequencia)) ?? 1) * n(c.valor));
	const divisao = new Map((b.divisao || []).map((d) => [n(d.produto), n(d.valor)]));
	const porLote = { L: (l) => t(l.lote), S: (l) => t(l.serie) }[t(b.contrLote).toUpperCase()] || ((l) => juntar([l.serie, l.lote], '/'));
	const lotes = new Map();
	for (const l of b.lotes || []) {
		if (!lotes.has(n(l.sequencia))) lotes.set(n(l.sequencia), []);
		lotes.get(n(l.sequencia)).push(porLote(l));
	}
	const referencias = new Map();
	for (const r of b.referencias || []) {
		if (!referencias.has(n(r.sequencia))) referencias.set(n(r.sequencia), []);
		referencias.get(n(r.sequencia)).push(`${t(r.referencia)}/${t(r.descricao)}`);
	}
	const editora = new Map((b.editora || []).map((e) => [n(e.produto), e]));
	const composicao = new Map();
	for (const c of b.composicao || []) {
		if (!composicao.has(n(c.item))) composicao.set(n(c.item), []);
		composicao.get(n(c.item)).push(c);
	}
	const brutoItem = new Map((b.itens || []).map((i) => [n(i.sequencia), i]));
	const totaisItens = { custo: 0, ultimo: 0, menor: 0, tabela: 0, tabelaTotal: 0, peso: 0, pesoSep: 0, pesoMov: 0, pesoFat: 0 };
	for (const item of dados.itens || []) {
		const i = brutoItem.get(n(item.sequencia));
		if (!i) { item.composicao = []; continue; }
		const quantidade = n(i.quantidade);
		const unitario = n(i.unitario);
		const uni = unidadesDe(unidadesPorProduto.get(n(i.produto)) || [], i.item_unid);
		const aux = caracPorItem.has(n(i.sequencia)) ? caracPorItem.get(n(i.sequencia)) : 1;
		const qtdCarac = aux ? quantidade / aux : 0;
		const valorDivisao = divisao.get(n(i.produto)) || 0;
		const pesoProduto = n(i.peso_produto);
		const pesoLinha = (q) => (n(i.peso_item) === 0 ? q * pesoProduto : n(i.peso_item));
		const tabelaTotal = arred(n(i.preco_tabela) * quantidade);
		const descTabela = arred(tabelaTotal - arred(unitario * quantidade));
		const ed = editora.get(n(i.produto)) || {};
		// Referência do produto (»Â1/»Â2): a ligada ao item ou a primeira do produto
		const refs = (b.refProduto || []).filter((r) => n(r.produto) === n(i.produto));
		const ref = (n(i.lig_referencia) && refs.find((r) => n(r.codigo) === n(i.lig_referencia))) || refs[0] || {};
		const comp = composicao.get(n(i.sequencia)) || (tipoWeb === 'orcamento_venda'
			? (b.composicaoPadrao || []).filter((c) => n(c.produto) === n(i.produto)).map((c) => ({ ...c, quantidade: n(c.quantidade) * (quantidade / (n(i.fator) || 1)) }))
			: []);
		const lotesItem = t(i.controla_lote).toUpperCase() === 'S' ? (lotes.get(n(i.sequencia)) || []) : [];
		Object.assign(item, camposDeUnidade(i, uni, { decQ, decU }), {
			codigo_cliente: t(i.codigo_cliente), descricao_reduzida: t(i.descricao_reduzida), descricao_cliente: t(i.descricao_cliente),
			referencia_codigo: t(ref.referencia), referencia_descricao: t(ref.descricao), aplicacao: t(i.aplicacao), mensagem: t(i.mensagem),
			classificacao_codigo: codigo(i.classificacao_codigo), local: t(i.local), quantidade_caracteristica: arred(qtdCarac, 4),
			custo_medio: n(i.custo_medio), ultimo_custo: n(i.ultimo_custo), preco_tabela: n(i.preco_tabela),
			custo_medio_total: arred(n(i.custo_medio) * quantidade), ultimo_custo_total: arred(n(i.ultimo_custo) * quantidade), preco_tabela_total: tabelaTotal,
			desconto_tabela: descTabela, percentual_desconto_tabela: tabelaTotal ? arred((descTabela / tabelaTotal) * 100) : 0,
			percentual_icms_st: n(i.aliquota_st), base_icms: n(i.base_icms), icms: n(i.icms), aliquota_icms: n(i.aliquota_icms),
			garantia_meses: n(i.garantia) || '', garantia_ate: n(i.garantia) ? somarMeses(baseGarantia, i.garantia) : '',
			lotes: lotesItem.join(', '), lotes_quebra: lotesItem.join('\n'),
			referencias: (referencias.get(n(i.sequencia)) || []).join(', '), referencias_quebra: (referencias.get(n(i.sequencia)) || []).join('\n'),
			peso: arred(pesoLinha(quantidade), 4), peso_total: arred(quantidade * pesoProduto, 4), valor_por_peso: pesoProduto ? arred(unitario / pesoProduto, 3) : 0,
			volumes: n(i.volumes), ambiente: t(i.ambiente), data_prevista_entrega: dataValida(i.data_prevista),
			quantidade_divisao: valorDivisao ? arred((n(i.qtde_carac_volume) > 0 ? n(i.qtde_carac_volume) : qtdCarac) / valorDivisao, 4) : 0,
			edicao_numero: t(ed.numero), edicao_mes_ano: t(ed.mes_ano), edicao_volume: t(ed.volume), edicao_status: t(ed.status),
			edicao_lancamento: dataValida(ed.lancamento), edicao_liberacao: dataValida(ed.liberacao), edicao_fechamento: dataValida(ed.fechamento),
			periodico_codigo: codigo(ed.periodico_codigo), periodico: t(ed.periodico),
			composicao: comp.map((c, k) => linhaSubproduto(c, k, baseGarantia)),
		});
		if (!('foto' in item)) item.foto = '';
		if (!('estoque_real' in item)) item.estoque_real = '';
		// Totais do desktop (»L3, »L4, »L0, »Â4, »Â5, »W0/»P24–»P27)
		totaisItens.custo += arred(arred(quantidade, decQ) * arred(i.custo_medio, decU));
		totaisItens.ultimo += arred(arred(quantidade, decQ) * arred(i.ultimo_custo, decU));
		totaisItens.menor += uni.menor ? (quantidade * (n(i.fator) || 1)) / n(uni.menor.fator) : 0;
		totaisItens.tabela += n(i.preco_tabela);
		totaisItens.tabelaTotal += n(i.preco_tabela) * quantidade;
		if (n(i.cadastro)) {
			totaisItens.peso += pesoLinha(quantidade);
			totaisItens.pesoSep += pesoLinha(n(i.qtde_separada));
			totaisItens.pesoMov += pesoLinha(n(i.qtde_mov));
			totaisItens.pesoFat += pesoLinha(n(i.qtde_faturada));
		}
	}

	// Subprodutos de todos os produtos (»»[SUBP]): soma por subproduto, em ordem de descrição
	const subprodutos = new Map();
	for (const c of b.composicao || []) {
		const s = subprodutos.get(n(c.codigo)) || { ...c, quantidade: 0 };
		s.quantidade += n(c.quantidade);
		subprodutos.set(n(c.codigo), s);
	}
	dados.subprodutos = [...subprodutos.values()].sort((a, z) => t(a.descricao).localeCompare(t(z.descricao), 'pt-BR'))
		.map((c, k) => ({ ...linhaSubproduto(c, k, baseGarantia), sequencia: k + 1 }));
	const custoSub = (b.composicao || []).reduce((s, c) => s + n(c.custo_medio) * n(c.quantidade), 0);
	const ultimoSub = (b.composicao || []).reduce((s, c) => s + n(c.ultimo_custo) * n(c.quantidade), 0);

	// Grades
	const unidadesPorGrade = new Map();
	for (const x of b.unidadesGrade || []) {
		if (!unidadesPorGrade.has(n(x.grade))) unidadesPorGrade.set(n(x.grade), []);
		unidadesPorGrade.get(n(x.grade)).push(x);
	}
	const colunasGrade = new Map();
	for (const x of b.itensGrade || []) {
		const coluna = t(x.coluna);
		if (!coluna) continue;
		if (!colunasGrade.has(n(x.grade))) colunasGrade.set(n(x.grade), new Map());
		const m = colunasGrade.get(n(x.grade));
		m.set(coluna, (m.get(coluna) || 0) + n(x.quantidade));
	}
	const brutoGrade = new Map((b.grades || []).map((g) => [n(g.sequencia), g]));
	for (const grade of dados.grades || []) {
		const g = brutoGrade.get(n(grade.sequencia)) || {};
		const cols = colunasGrade.get(n(g.grade || grade.codigo)) || new Map();
		Object.assign(grade, camposDeUnidade({ ...g, quantidade: g.quantidade ?? grade.quantidade, unitario: g.unitario ?? grade.unitario }, unidadesDe(unidadesPorGrade.get(n(g.grade)) || [], g.item_unid), { decQ, decU }), {
			classificacao_codigo: codigo(g.classificacao_codigo), local: t(g.local), ipi: 0, percentual_ipi: 0,
			quantidades_itens: [...cols.entries()].sort(([a], [z]) => a.localeCompare(z, 'pt-BR')).map(([c, q]) => `${c}: ${qtdTexto(q)}`).join(', '),
		});
	}
	const todasColunas = new Set();
	for (const m of colunasGrade.values()) for (const c of m.keys()) todasColunas.add(c);

	// Serviços
	const brutoServico = new Map((b.servicos || []).map((s) => [n(s.sequencia), s]));
	for (const servico of dados.servicos || []) {
		const s = brutoServico.get(n(servico.sequencia)) || {};
		Object.assign(servico, {
			marca: t(s.marca), modelo: t(s.modelo), tipo: t(s.tipo), outro_codigo: t(s.outro_codigo),
			garantia_meses: n(s.garantia) || '', garantia_ate: n(s.garantia) ? somarMeses(baseGarantia, s.garantia) : '',
		});
	}
	dados.parcelas_servico = (b.parcelasServico || []).map((p) => ({
		numero: n(p.numero), valor: n(p.valor), vencimento: dataValida(p.vencimento), tipo_recebimento: t(p.tipo_recebimento), dias: diasAteVencimento(p.vencimento, hoje),
	}));

	// Séries de posição fixa (Q00–Q39, V00–V47, W15–W62)
	dados.classificacao_fixa = fixas((b.classificacoes || []).map((c) => ({ codigo: codigo(c.codigo), ncm: t(c.ncm), descricao: t(c.descricao) })), 10, 'p', ['codigo', 'ncm', 'descricao']);
	dados.parcela_fixa = fixas(dados.parcelas || [], 12, 'p', ['numero', 'valor', 'vencimento', 'tipo_recebimento']);
	dados.parcela_servico_fixa = fixas(dados.parcelas_servico, 12, 'p', ['numero', 'valor', 'vencimento', 'tipo_recebimento']);

	// Documento
	const observacaoFixa = String(v.tipo) === '3' ? textoBanco(emp.mens_tec) : emp.observacoes;
	Object.assign(dados.documento, {
		status_codigo: codigo(o.status), hora_previsao: t(o.hora_previsao).replace(/^00:00$/, ''), tabela: t(o.tabela), tabela_preco_codigo: codigo(o.tabela_preco_codigo),
		tabela_preco: t(b.tabelaPreco && b.tabelaPreco.descricao), dados_complementares: t(o.dados_complementares), observacao_fixa: t(observacaoFixa),
		garantia: t(emp.garantia), placa_veiculo: t(o.placa_veiculo), uf_veiculo: t(o.uf_veiculo), numero_veiculo: t(o.numero_veiculo),
		prazo_medio: n(o.prazo_medio), volumes: n(o.volumes), especie: t(o.especie), metros_cubicos: n(o.metros_cubicos),
		peso_bruto: n(o.peso_bruto), peso_liquido: n(o.peso_liquido),
		caracteristica_peso: t(b.caracPeso && b.caracPeso.descricao), caracteristica_volume: t(b.caracVolume && b.caracVolume.descricao),
		contrato_solicitante: t(o.contrato_solicitante), os_solicitante: t(o.os_solicitante), empenho_produto: t(o.empenho_produto), empenho_servico: t(o.empenho_servico),
		responsavel_coleta_codigo: codigo(o.resp_coleta), responsavel_coleta: t(b.respColeta && b.respColeta.nome),
		colunas_grade: [...todasColunas].sort((a, z) => a.localeCompare(z, 'pt-BR')).join(' | '),
	});

	// Totais
	const tot = dados.totais;
	const servicosBruto = n(o.total_servicos) || tot.servicos_bruto;
	Object.assign(tot, {
		base_ipi: n(o.base_ipi), base_icms_st: n(o.base_icms_st), icms_recolhido: n(o.icms_recolhido), irrf: n(o.irrf), inss: n(o.inss),
		base_icms: arred((b.itens || []).reduce((s, i) => s + n(i.base_icms), 0)), icms: arred((b.itens || []).reduce((s, i) => s + n(i.icms), 0)),
		preco_tabela_unitarios: arred(totaisItens.tabela, 4), preco_tabela: arred(totaisItens.tabelaTotal),
		custo_medio_produtos: arred(totaisItens.custo), ultimo_custo_produtos: arred(totaisItens.ultimo),
		custo_medio_subprodutos: arred(custoSub), ultimo_custo_subprodutos: arred(ultimoSub), quantidade_menor_unidade: arred(totaisItens.menor, 4),
		percentual_desconto_produtos: tot.produtos_bruto ? arred((tot.desconto_produtos / tot.produtos_bruto) * 100) : 0,
		percentual_desconto_servicos: tot.servicos_bruto ? arred((tot.desconto_servicos / tot.servicos_bruto) * 100) : 0,
		produtos_tributos: arred(tot.geral - servicosBruto),
		peso_produtos: arred(totaisItens.peso, 4), peso_separado: arred(totaisItens.pesoSep, 4), peso_movimentado: arred(totaisItens.pesoMov, 4), peso_faturado: arred(totaisItens.pesoFat, 4),
		quantidade_parcelas_servico: dados.parcelas_servico.length, parcelas_servico: arred(dados.parcelas_servico.reduce((s, p) => s + p.valor, 0)),
	});
	return dados;
}

// ------------------------------------------------------------------------------------------------- tardios

/**
 * Foto (»Á8, a primeira de fotos_prod) e estoque real no setor do documento (»Ê8, fórmula do estoque real da empresa):
 * pesados, só quando o modelo (texto do corpo, cabeçalho e rodapé) usa.
 */
async function tardios(dados, ctx = {}, texto = '') {
	const usa = (campo) => new RegExp(`\\{\\{\\s*item\\.${campo}\\b`).test(String(texto || ''));
	const produtos = ctx.produtos || [];
	const porCodigo = new Map();
	for (const item of dados.itens || []) {
		if (!porCodigo.has(Number(item.codigo))) porCodigo.set(Number(item.codigo), []);
		porCodigo.get(Number(item.codigo)).push(item);
	}
	const tarefas = [];
	if (usa('foto') && produtos.length) {
		tarefas.push(seguro('fotos dos produtos', consultar(`SELECT f.PRODUTO produto, f.FOTO foto FROM ${P()}_publico.fotos_prod f
			JOIN (SELECT PRODUTO, MIN(SEQ) seq FROM ${P()}_publico.fotos_prod WHERE PRODUTO IN (:lista) GROUP BY PRODUTO) m ON m.PRODUTO = f.PRODUTO AND m.seq = f.SEQ`,
		{ lista: produtos })).then((fotos) => {
			const { mimeImagem } = require('./venda');
			for (const f of fotos) {
				const buf = f.foto ? Buffer.from(f.foto) : null;
				const mime = buf && mimeImagem(buf);
				if (mime) for (const item of porCodigo.get(n(f.produto)) || []) item.foto = `data:${mime};base64,${buf.toString('base64')}`;
			}
		}));
	}
	if (usa('estoque_real') && produtos.length && ctx.setor) {
		const { getEstoqueReal } = require('../../compras/setor');
		tarefas.push(...produtos.map((p) => seguro('estoque real', Promise.resolve(getEstoqueReal(p, ctx.setor, ctx.filial)), null).then((saldo) => {
			for (const item of porCodigo.get(p) || []) item.estoque_real = saldo === null || saldo === undefined ? '' : n(saldo);
		})));
	}
	await Promise.all(tarefas);
	return dados;
}

// ------------------------------------------------------------------------------------------------- exemplo

/** Dados de exemplo (prévia sem registro), no formato do resultado de carregar(). */
function exemplo(tipo) {
	const os = tipo === 'ordem_servico';
	return {
		orca: {
			quilometragem: 45230, hora_previsao: '14:00', tabela: '1', tabela_preco_codigo: 3, dados_complementares: 'Pedido do cliente nº 8812',
			placa_veiculo: 'ABC1D23', uf_veiculo: 'PR', numero_veiculo: '12', peso_bruto: 98.5, peso_liquido: 92.3, base_ipi: 1519.6, base_icms_st: 0, icms_recolhido: 0,
			irrf: 0, inss: 0, prazo_medio: 60, contrato_solicitante: 'CT-2026/15', os_solicitante: 'OS-778', empenho_produto: 'EMP-1001', empenho_servico: 'EMP-1002',
			volumes: 3, especie: 'CAIXA', metros_cubicos: 1.25, status: 2, resp_coleta: os ? 12 : 0,
		},
		cliente: { local_trabalho: 'Matriz', cargo: 'Comprador', rede_codigo: 4, rede_nome: 'Rede Exemplo', email_fiscal: 'nfe@cliente-exemplo.com.br' },
		veiculo: { placa: 'ABC1D23', marca: 'Marca Exemplo', modelo: 'Furgão 1.6', ano: '2022', combustivel: 'Flex', frota: 'F-07' },
		tabelaPreco: { descricao: 'Tabela varejo' }, respColeta: os ? { nome: 'Paulo Técnico' } : {}, caracPeso: { descricao: 'Peso' }, caracVolume: { descricao: 'Volume' },
		empresa: { garantia: '90 dias contra defeitos de fabricação', observacoes: 'Preços sujeitos a alteração sem aviso prévio.', mens_tec: 'Equipamento testado na oficina.' },
		vendedor: { endereco: 'Rua do Vendedor', numero: '10', bairro: 'Zona 7', cidade: 'Maringá', uf: 'PR', cep: '87020000', data_ativacao: '2020-03-02' },
		vendedores: [
			{ codigo: 7, nome: 'João Vendedor', apelido: 'João', endereco: 'Rua do Vendedor', numero: '10', bairro: 'Zona 7', cidade: 'Maringá', uf: 'PR', cep: '87020000', telefone: '4430001111', celular: '44988887777', email: 'joao@exemplo.com.br', data_ativacao: '2020-03-02' },
			{ codigo: 9, nome: 'Carla Representante', apelido: 'Carla', cidade: 'Londrina', uf: 'PR', celular: '43988881234', email: 'carla@exemplo.com.br' },
		],
		usuario: { codigo: 1, endereco: 'Rua das Flores', numero: '100', bairro: 'Centro', cidade: 'Maringá', uf: 'PR', cep: '87010000', telefone: '4430000000', celular: '44999990000' },
		itens: [1, 2, 3].map((sequencia) => ({
			sequencia, produto: 1000 + sequencia, fator: 1, item_unid: 1, cadastro: 1000 + sequencia, quantidade: { 1: 4, 2: 1, 3: 30.5 }[sequencia],
			unitario: { 1: 389.9, 2: 1450, 3: 3.2 }[sequencia], custo_medio: { 1: 210, 2: 820, 3: 1.4 }[sequencia], ultimo_custo: { 1: 215, 2: 830, 3: 1.5 }[sequencia],
			preco_tabela: { 1: 399.9, 2: 1450, 3: 3.5 }[sequencia], peso_item: 0, peso_produto: { 1: 12.5, 2: 38, 3: 0.05 }[sequencia], volumes: 1,
			base_icms: 0, icms: 0, aliquota_icms: 0, aliquota_st: 0, garantia: sequencia === 1 ? 12 : 0, controla_lote: sequencia === 3 ? 'S' : 'N',
			descricao_reduzida: { 1: 'Cadeira giratória', 2: 'Mesa reunião', 3: 'Cabo Cat6' }[sequencia], aplicacao: '', mensagem: sequencia === 1 ? 'Montagem inclusa' : '',
			classificacao_codigo: sequencia, codigo_cliente: sequencia === 1 ? 'CLI-CAD-01' : '', descricao_cliente: sequencia === 1 ? 'Cadeira da recepção' : '',
			local: { 1: 'A-01-03', 2: 'B-02-01', 3: 'C-05-10' }[sequencia], ambiente: sequencia < 3 ? 'Escritório' : '', data_prevista: '',
		})),
		unidades: [
			{ produto: 1001, item: 1, sigla: 'UN', fator: 1, descricao: 'Unidade' },
			{ produto: 1002, item: 1, sigla: 'UN', fator: 1, descricao: 'Unidade' },
			{ produto: 1003, item: 1, sigla: 'M', fator: 1, descricao: 'Metro' }, { produto: 1003, item: 2, sigla: 'CX', fator: 305, descricao: 'Caixa com 305 m' },
		],
		lotes: [{ sequencia: 3, lote: 'L-2026-04', serie: '' }], contrLote: 'L',
		referencias: [{ sequencia: 1, referencia: 'REF-10', descricao: 'Preta' }], refProduto: [{ produto: 1001, codigo: 1, referencia: 'REF-10', descricao: 'Preta' }],
		classificacoesCodigo: [{ codigo: 1, ncm: '94013000' }, { codigo: 2, ncm: '94033000' }, { codigo: 3, ncm: '85444900' }],
		classificacoes: [{ codigo: 1, ncm: '94013000', descricao: 'Assentos giratórios' }, { codigo: 2, ncm: '94033000', descricao: 'Móveis de madeira para escritório' }],
		composicao: os ? [] : [
			{ item: 1, seq: 1, codigo: 2001, quantidade: 1, descricao: 'Assento estofado', descricao_reduzida: 'Assento', unidade: 'UN', custo_medio: 95, ultimo_custo: 98, garantia: 12, codigo_barras: '7890000002001', identificacao_1: 'AS-01' },
			{ item: 1, seq: 2, codigo: 2002, quantidade: 1, descricao: 'Base giratória', descricao_reduzida: 'Base', unidade: 'UN', custo_medio: 70, ultimo_custo: 72, garantia: 0 },
			{ item: 2, seq: 1, codigo: 2003, quantidade: 1, descricao: 'Tampo 2,00 m', unidade: 'UN', custo_medio: 500, ultimo_custo: 510, garantia: 0 },
			{ item: 2, seq: 2, codigo: 2004, quantidade: 4, descricao: 'Pé metálico', unidade: 'UN', custo_medio: 60, ultimo_custo: 62, garantia: 0 },
		],
		grades: [{ sequencia: 1, grade: 15, quantidade: 12, fator: 1, unitario: 39.9, item_unid: 1, local: 'D-01', classificacao_codigo: 4 }],
		unidadesGrade: [{ grade: 15, item: 1, sigla: 'UN', fator: 1, descricao: 'Unidade' }, { grade: 15, item: 2, sigla: 'PC', fator: 6, descricao: 'Pacote com 6' }],
		itensGrade: [{ grade: 15, coluna: 'P', quantidade: 4 }, { grade: 15, coluna: 'M', quantidade: 5 }, { grade: 15, coluna: 'G', quantidade: 3 }],
		servicos: [{ sequencia: 1, marca: '', modelo: '', tipo: os ? 'Manutenção' : 'Instalação', outro_codigo: '', garantia: 3 }],
		parcelasServico: [{ numero: 1, valor: 180, vencimento: '2027-01-10', tipo_recebimento: 'Boleto' }, { numero: 2, valor: 180, vencimento: '2027-02-10', tipo_recebimento: 'Boleto' }],
		contexto: {},
	};
}

module.exports = { carregar, montar, tardios, exemplo, somarMeses, diasAteVencimento, fixas };
