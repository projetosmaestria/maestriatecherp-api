const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const helper = require('../../../utils/helper.util');
const transacoesVendedor = require('../../fiscal/tributacao/transacao_venda');
const t = require('./tabelas');
const r = require('./regras');
const pagamentoFrete = require('./pagamento_frete');

/*
 * Leituras do cadastro de MDF-e (SAX desktop: u_cadastroMDFE.pas): opções da tela, dados de cada empresa
 * (cmbEmpresaChange/cmbTransacaoChange/cmbSERIEChange), municípios da UF, documento referenciado (LocalizaFaturamento,
 * localizaCte, VerPesoBruto e VerProdutoPredominante), veículo e reboque (LocalizaVeiculo/LocalizaReboque), condutor
 * (LocalizaMotorista), seguradora e o MDF-e gravado no formato da tela (PreencheDados).
 */

class ErroCadastroMdfe extends Error {
	constructor(status, mensagem, detalhes = {}) {
		super(mensagem);
		this.status = status;
		this.detalhes = detalhes;
	}
}

const PRI = () => b.PRI();
const PUB = () => b.PUB();
const consultar = (sql, repl, transaction) => b.consultar(sql, repl, transaction);
const n = (v) => Number(v) || 0;
const tx = (v) => String(v ?? '').trim();
const raizCnpj = (cnpj) => r.digitos(cnpj).slice(0, 8);
const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;

// Estrutura de cad_mdfe (bancos antigos não têm algumas colunas nem a tabela da carga fracionada), lida uma vez por empresa
const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura(transaction) {
	const cache = estruturaCache();
	// Sem as tabelas do pagamento, confere de novo a cada vez: elas podem ser criadas com a API no ar
	if (!cache.colunas || !cache.pagamento) {
		const tabelas = await consultar(`SELECT TABLE_NAME nome FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco
			AND TABLE_NAME IN ('cad_mdfe', 'cad_mdfe_mun_descarga', 'mdfe_seguros', :pagamento)`, { banco: String(PRI()).replace(/`/g, ''), pagamento: pagamentoFrete.TABELAS }, transaction);
		const nomes = new Set(tabelas.map((l) => String(l.nome).toLowerCase()));
		if (!nomes.has('cad_mdfe')) throw new ErroCadastroMdfe(409, 'O banco desta empresa não tem o MDF-e. Atualize o banco pelo MaestriaTech desktop e tente de novo.');
		const colunas = await consultar(`SELECT COLUMN_NAME nome FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'cad_mdfe'`,
			{ banco: String(PRI()).replace(/`/g, '') }, transaction);
		cache.colunas = new Set(colunas.map((l) => String(l.nome).toLowerCase()));
		cache.munDescarga = nomes.has('cad_mdfe_mun_descarga');
		cache.seguros = nomes.has('mdfe_seguros');
		cache.pagamento = pagamentoFrete.TABELAS.every((x) => nomes.has(x));
	}
	return {
		...cache,
		tem: (coluna) => cache.colunas.has(String(coluna).toLowerCase()),
		cargaFracionada: cache.colunas.has('carga_fracionada') && cache.munDescarga,
	};
}

/** Empresas ativas liberadas ao usuário. `condicao` é o trecho de filiais_usuario.condicao(req, 'e.FILIAL'). */
async function empresas(condicao) {
	const linhas = await consultar(`SELECT e.FILIAL filial, COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) nome, TRIM(e.RAZAO_SOCIAL) razao, TRIM(e.ESTADO) uf,
		e.COD_CIDADE_IBGE municipio, TRIM(e.CNPJ) cnpj FROM ${PRI()}.empresas e WHERE e.SITUACAO = 'A'${condicao} ORDER BY e.FILIAL`);
	return linhas.map((e) => ({ filial: n(e.filial), texto: `${String(e.filial).padStart(3, '0')} - ${e.nome || ''}`, uf: e.uf || '', municipio: n(e.municipio), cnpj: e.cnpj || '', nome: (e.razao || e.nome || '').slice(0, 60).trim() }));
}

/** Opções fixas da tela, as empresas liberadas e a regra do vendedor padrão (parâmetro VENDEDOR_PRINC). */
async function opcoes({ condicaoEmpresas, usuario }) {
	const [lista, param, estruturaBanco] = await Promise.all([
		empresas(condicaoEmpresas),
		consultar(`SELECT VENDEDOR_PRINC v FROM ${PRI()}.parametros LIMIT 1`).catch(() => []),
		estrutura(),
	]);
	const regraVendedor = tx(param[0] && param[0].v);
	return {
		empresas: lista,
		ufs: t.UFS,
		emitentes: t.opcoes(t.EMITENTES), transportadores: t.opcoes(t.TRANSPORTADORES), unidades_carga: t.opcoes(t.UNIDADES_CARGA),
		modais: t.opcoes(t.MODAIS), carrocerias: t.opcoes(t.CARROCERIAS), rodados: t.opcoes(t.RODADOS), proprietarios: t.opcoes(t.PROPRIETARIOS),
		eixos: t.opcoes(t.EIXOS), tipos_carga: t.opcoes(t.TIPOS_CARGA), unidades_peso: t.opcoes(t.UNIDADES_PESO),
		responsaveis_seguro: t.opcoes(t.RESPONSAVEIS_SEGURO), tipos_carga_fracionada: t.TIPOS_CARGA_FRACIONADA,
		// Como o desktop (cmbTransacaoChange): L e O = usuário logado; C e V = em branco
		vendedor_padrao: ['L', 'O'].includes(regraVendedor) ? usuario : null,
		recursos: { carga_fracionada: estruturaBanco.cargaFracionada, eixos: estruturaBanco.tem('QUANTIDADE_EIXOS_VEICULO') },
		pagamento: {
			disponivel: estruturaBanco.pagamento, formas: t.opcoesPagamento(t.FORMAS_PAGAMENTO), recebimentos: t.opcoesPagamento(t.RECEBIMENTOS_PAGAMENTO),
			componentes: t.opcoesPagamento(t.COMPONENTES_PAGAMENTO), antecipacoes: t.opcoesPagamento(t.ANTECIPACOES_PAGAMENTO),
		},
		limites: t.LIMITES,
	};
}

/**
 * Dados de uma empresa para o cadastro: transações de MDF-e (TIPO H, ativas, liberadas ao vendedor como o desktop) com
 * as séries de modelo 58 de cada uma, RNTRC (param_cte), UF e cidade da empresa e o ambiente da NF-e.
 */
async function empresa(filial, { req, transacaoAtual = 0 } = {}) {
	const [emp] = await consultar(`SELECT e.FILIAL filial, TRIM(e.ESTADO) uf, e.COD_CIDADE_IBGE municipio, TRIM(e.CNPJ) cnpj FROM ${PRI()}.empresas e
		WHERE e.FILIAL = :filial AND e.SITUACAO = 'A'`, { filial });
	if (!emp) throw new ErroCadastroMdfe(404, `Empresa ${filial} não encontrada ou inativa.`);
	const liberadas = await transacoesVendedor.liberadasAoVendedor(req, filial);
	const [transacoes, rntrc] = await Promise.all([
		consultar(`SELECT tr.CODIGO codigo, TRIM(tr.NOME) nome, tr.COMISSAO comissao, tr.REFERENCIAR referenciar,
			CONCAT_WS(',', tr.SERIE1, tr.SERIE2, tr.SERIE3, tr.SERIE4, tr.SERIE5) series
			FROM ${PRI()}.transacoes tr WHERE tr.FILIAL = :filial AND tr.TIPO = 'H' AND COALESCE(tr.ATIVA, 'S') <> 'N'
			ORDER BY tr.NOME`, { filial }),
		consultar(`SELECT TRIM(RNTRC) rntrc FROM ${PRI()}.param_cte WHERE FILIAL = :filial LIMIT 1`, { filial }).catch(() => []),
	]);
	// A transação já gravada no MDF-e continua na lista ao alterar, mesmo que não esteja mais liberada ao usuário
	const visiveis = transacoes.filter((x) => !liberadas || liberadas.includes(n(x.codigo)) || n(x.codigo) === n(transacaoAtual));
	const codigosSerie = [...new Set(visiveis.flatMap((x) => String(x.series || '').split(',').map(n)).filter(Boolean))];
	const series = codigosSerie.length ? await consultar(`SELECT s.CODIGO codigo, TRIM(s.NOME) nome, TRIM(s.SERIE) serie, s.NUM_AUTO num_auto, s.ULT_NF ult,
		TRIM(s.DADOS_ADICIONAIS1) d1, TRIM(s.DADOS_ADICIONAIS2) d2, TRIM(s.DADOS_ADICIONAIS3) d3, TRIM(s.DADOS_ADICIONAIS4) d4
		FROM ${PRI()}.series s WHERE s.CODIGO IN (:codigos) AND s.MOD_SINTEGRA = '58'`, { codigos: codigosSerie }) : [];
	const porCodigo = new Map(series.map((s) => [n(s.codigo), s]));
	const rntrcEmpresa = r.digitos(rntrc[0] && rntrc[0].rntrc);
	return {
		filial: n(emp.filial), uf: emp.uf || '', municipio: n(emp.municipio),
		rntrc: rntrcEmpresa.length === 8 && !/^0+$/.test(rntrcEmpresa) ? rntrcEmpresa : '',
		transacoes: visiveis.map((x) => ({
			codigo: n(x.codigo), nome: x.nome, vendedor_padrao: x.referenciar !== 'S' && x.comissao === 'S',
			series: String(x.series || '').split(',').map(n).filter((c) => porCodigo.has(c)).map((c) => {
				const s = porCodigo.get(c);
				return {
					codigo: c, texto: `${s.nome}${s.serie ? ` - série ${s.serie}` : ''}`, numeracao: tx(s.num_auto) || '0', proximo: n(s.ult) + 1,
					dados_adicionais: [s.d1, s.d2, s.d3, s.d4].map(tx),
				};
			}),
		// Transação sem série de MDF-e (modelo 58) não serve para o cadastro (a já gravada continua para alterar)
		})).filter((x) => x.series.length || x.codigo === n(transacaoAtual)),
	};
}

/** Municípios da UF (código IBGE e nome), em ordem alfabética. */
async function municipios(uf) {
	const sigla = tx(uf).toUpperCase();
	if (!t.UFS.includes(sigla)) throw new ErroCadastroMdfe(422, 'UF inválida.');
	const linhas = await consultar(`SELECT m.CODIGO_IBGE ibge, TRIM(m.NOME) nome FROM ${PUB()}.municipios m JOIN ${PUB()}.estados e ON e.CODIGO = m.UF
		WHERE e.SIGLA = :uf AND m.CODIGO_IBGE > 0 ORDER BY m.NOME`, { uf: sigla });
	return linhas.map((m) => ({ ibge: n(m.ibge), nome: m.nome }));
}

/**
 * Documento próprio para referenciar (NF-e: cad_nf; CT-e: cad_cte), com o valor, o peso e o produto para os totais
 * da carga. Mesma matriz/filial (raiz do CNPJ) da empresa do MDF-e, como o desktop; transação de conhecimento ou
 * complemento (L/H) não entra; cancelado e sem chave também não.
 */
async function documento({ filial, tipo, codigo }, transaction) {
	const [emp] = await consultar(`SELECT TRIM(CNPJ) cnpj FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial }, transaction);
	if (!emp) throw new ErroCadastroMdfe(404, `Empresa ${filial} não encontrada.`);
	if (tipo === 'CTE') {
		const [c] = await consultar(`SELECT c.ID_CTE codigo, c.NUMERO_CTE numero, TRIM(s.NOME) serie, TRIM(c.CHAVE_CTE) chave, c.TOTAL_CARGA valor,
			c.TOTAL_PRESTACAO_SERVICO total, TRIM(c.PRODUTO_PREDOMINANTE) produto, c.LIG_ID_TOMADOR cliente, TRIM(cl.NOME) nome, c.CANCELADA cancelada,
			TRIM(e.CNPJ) cnpj, c.UF_FIM uf_destino, c.COD_MUN_FIM municipio_destino,
			(SELECT i.QUANTIDADE FROM ${PRI()}.cte_itens_carga i WHERE i.LIG_ID_CTE = c.ID_CTE AND i.TIPO_MEDIDA LIKE '%PESO%' ORDER BY i.ID LIMIT 1) peso
			FROM ${PRI()}.cad_cte c LEFT JOIN ${PRI()}.series s ON s.CODIGO = c.LIG_ID_SERIE LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = c.LIG_ID_FILIAL
			LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = c.LIG_ID_TOMADOR WHERE c.ID_CTE = :codigo`, { codigo }, transaction);
		if (!c) throw new ErroCadastroMdfe(404, `CT-e ${codigo} não encontrado.`);
		conferirDocumento(c, emp, `O CT-e ${c.numero}`);
		return paraDocumento('CTE', c);
	}
	const [nf] = await consultar(`SELECT nf.CODIGO codigo, nf.NUMERO_NF numero, TRIM(s.NOME) serie, TRIM(nf.CHAVE_NFE) chave, nf.TOTAL_NF valor, nf.TOTAL_NF total,
		nf.PESO_BRUTO peso, nf.CODIGO_CLI_FOR cliente, IF(nf.CLI_FOR = 'F', TRIM(f.RAZAO_SOCIAL), TRIM(cl.NOME)) nome, nf.CANCELADA cancelada,
		TRIM(e.CNPJ) cnpj, tr.TIPO tipo_transacao,
		(SELECT TRIM(p.DESCRICAO) FROM ${PRI()}.mvto_produtos m LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = m.PRODUTO WHERE m.CHAVE_MVTO = nf.CODIGO ORDER BY m.ITEM LIMIT 1) produto
		FROM ${PRI()}.cad_nf nf LEFT JOIN ${PRI()}.series s ON s.CODIGO = nf.SERIE LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = nf.FILIAL
		LEFT JOIN ${PRI()}.transacoes tr ON tr.FILIAL = nf.FILIAL AND tr.CODIGO = nf.TRANSACAO
		LEFT JOIN ${PUB()}.cad_clie cl ON nf.CLI_FOR <> 'F' AND cl.CODIGO = nf.CODIGO_CLI_FOR
		LEFT JOIN ${PUB()}.cad_forn f ON nf.CLI_FOR = 'F' AND f.CODIGO = nf.CODIGO_CLI_FOR
		WHERE nf.CODIGO = :codigo`, { codigo }, transaction);
	if (!nf) throw new ErroCadastroMdfe(404, `Faturamento ${codigo} não encontrado.`);
	conferirDocumento(nf, emp, `A nota ${nf.numero}`);
	if (['L', 'H'].includes(tx(nf.tipo_transacao))) throw new ErroCadastroMdfe(422, `A nota ${nf.numero} é de conhecimento ou complemento e não entra no MDF-e.`);
	return paraDocumento('NFE', nf);
}

function conferirDocumento(doc, emp, rotulo) {
	if (raizCnpj(doc.cnpj) !== raizCnpj(emp.cnpj)) throw new ErroCadastroMdfe(422, `${rotulo} deve ser da mesma matriz/filial da empresa do MDF-e.`);
	if (doc.cancelada === 'S') throw new ErroCadastroMdfe(422, `${rotulo} está cancelada.`);
	if (!r.chaveValida(r.digitos(doc.chave))) throw new ErroCadastroMdfe(422, `${rotulo} não tem chave de acesso: transmita o documento antes de referenciá-lo.`);
}

const paraDocumento = (tipo, d) => ({
	tipo, codigo: n(d.codigo), numero: n(d.numero), serie: d.serie || '', chave: r.digitos(d.chave), cliente: n(d.cliente), nome: d.nome || '',
	total: Math.round(Number(d.total || 0) * 100) / 100, valor: Math.round(Number(d.valor || 0) * 100) / 100,
	peso: Math.round(Number(d.peso || 0) * 1000) / 1000, produto: d.produto || '',
});

/** Veículo (tração) ou reboque do cadastro de veículos, como o desktop lê do cad_veic e do proprietário (cad_forn). */
async function veiculo(codigo, { cnpjEmpresa = '' } = {}) {
	const [v] = await consultar(`SELECT v.CODIGO codigo, TRIM(v.PLACA) placa, TRIM(v.UF_PLACA) uf, TRIM(v.RENAVAN) renavam, v.TARA tara, v.PESO peso,
		v.INFO_RODO_TIPO_CARROCERIA carroceria, v.INFO_RODO_TIPO_RODADO rodado, v.TPPROP tipo_proprietario, TRIM(v.VEICULO_PROPRIETARIO_RNTRC) rntrc,
		v.REBOQUE_CAPACIDADE capacidade, v.REBOQUE_TIPO_CARROCERIA carroceria_reboque, v.REBOQUE_TIPO_PROPRIETARIO tipo_proprietario_reboque,
		TRIM(v.REBOQUE_PROPRIETARIO_RNTRC) rntrc_reboque,
		TRIM(pv.RAZAO_SOCIAL) prop_nome, TRIM(pv.CNPJ) prop_documento, TRIM(pv.INSCRICAO) prop_ie, TRIM(pv.ESTADO) prop_uf,
		TRIM(pr.RAZAO_SOCIAL) reb_nome, TRIM(pr.CNPJ) reb_documento, TRIM(pr.INSCRICAO) reb_ie, TRIM(pr.ESTADO) reb_uf
		FROM ${PUB()}.cad_veic v LEFT JOIN ${PUB()}.cad_forn pv ON pv.CODIGO = v.VEICULO_PROPRIETARIO_ID
		LEFT JOIN ${PUB()}.cad_forn pr ON pr.CODIGO = v.REBOQUE_PROPRIETARIO_ID WHERE v.CODIGO = :codigo`, { codigo });
	if (!v) throw new ErroCadastroMdfe(404, `Veículo ${codigo} não encontrado.`);
	const codigoLista = (valor, mapa, padrao) => {
		const c = tx(valor).padStart(2, '0');
		return mapa[c] ? c : padrao;
	};
	const tipoProp = (valor) => (t.PROPRIETARIOS[tx(valor)] ? tx(valor) : '1');
	const placa = r.placaGravada(r.placaLimpa(v.placa));
	const proprioDe = (documento) => !r.digitos(documento) || raizCnpj(documento) === raizCnpj(cnpjEmpresa);
	return {
		codigo: n(v.codigo),
		tracao: {
			placa, uf: v.uf || '', renavam: r.digitos(v.renavam), tara: Number(v.tara) || 0, peso: Number(v.peso) || 0,
			carroceria: codigoLista(v.carroceria, t.CARROCERIAS, '00'), rodado: codigoLista(v.rodado, t.RODADOS, ''),
			proprio: proprioDe(v.prop_documento),
			proprietario: { nome: v.prop_nome || '', cpf_cnpj: v.prop_documento || '', ie: v.prop_ie || '', rntrc: r.digitos(v.rntrc), uf: v.prop_uf || '', tipo: tipoProp(v.tipo_proprietario) },
		},
		reboque: {
			placa, uf: v.uf || '', renavam: r.digitos(v.renavam), tara: Number(v.tara) || 0, capacidade: Number(v.capacidade) || 0,
			carroceria: codigoLista(v.carroceria_reboque || v.carroceria, t.CARROCERIAS, '00'),
			proprio: proprioDe(v.reb_documento),
			proprietario: {
				nome: v.reb_nome || '', cpf_cnpj: v.reb_documento || '', ie: v.reb_ie || '', rntrc: r.digitos(v.rntrc_reboque || v.rntrc), uf: v.reb_uf || '',
				tipo: tipoProp(v.tipo_proprietario_reboque),
			},
		},
	};
}

/** Condutor (colaborador): nome e CPF. */
async function condutor(codigo) {
	const [c] = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(CPF) cpf FROM ${PUB()}.cad_vend WHERE CODIGO = :codigo`, { codigo });
	if (!c) throw new ErroCadastroMdfe(404, `Colaborador ${codigo} não encontrado.`);
	const cpf = r.digitos(c.cpf);
	return { codigo: n(c.codigo), nome: c.nome || '', cpf: cpf.length === 11 ? r.cpfFormatado(cpf) : '' };
}

/** Seguradoras pelo código (ID), com CNPJ, responsável e os números padrão. */
async function seguradoras(ids, transaction) {
	const lista = [...new Set(ids.map(n).filter(Boolean))];
	if (!lista.length) return new Map();
	const linhas = await consultar(`SELECT ID id, TRIM(NOME) nome, TRIM(CNPJ) cnpj, TRIM(NOME_RESPONSAVEL) responsavel, TRIM(CPF_RESPONSAVEL) cpf_responsavel,
		TRIM(NUMERO_APOLICE) apolice, TRIM(NUMERO_AVERBACAO) averbacao FROM ${PRI()}.seguradora WHERE ID IN (:lista)`, { lista }, transaction);
	return new Map(linhas.map((s) => [n(s.id), { ...s, id: n(s.id) }]));
}

/** Nomes dos municípios pelo código IBGE: Map(ibge → { nome, uf }). */
async function nomesMunicipios(codigos, transaction) {
	const lista = [...new Set(codigos.map(n).filter(Boolean))];
	if (!lista.length) return new Map();
	const linhas = await consultar(`SELECT m.CODIGO_IBGE ibge, TRIM(m.NOME) nome, e.SIGLA uf FROM ${PUB()}.municipios m JOIN ${PUB()}.estados e ON e.CODIGO = m.UF
		WHERE m.CODIGO_IBGE IN (:lista)`, { lista }, transaction);
	return new Map(linhas.map((m) => [n(m.ibge), { nome: m.nome, uf: m.uf }]));
}

/** Códigos das UFs do percurso (estados.CODIGO, que é o que a transmissão junta com cad_mdfe_trajeto): Map(sigla → código). */
async function codigosUf(siglas, transaction) {
	if (!siglas.length) return new Map();
	const linhas = await consultar(`SELECT CODIGO codigo, SIGLA sigla FROM ${PUB()}.estados WHERE SIGLA IN (:siglas)`, { siglas }, transaction);
	return new Map(linhas.map((e) => [e.sigla, n(e.codigo)]));
}

/** MDF-e gravado no formato do formulário (PreencheDados), só de empresa liberada. */
async function paraEdicao(id, { filialLiberada }) {
	const est = await estrutura();
	const codigo = codigoReal(id);
	const [m] = await consultar(`SELECT m.*, TRIM(s.NOME) serie_nome, TRIM(s.SERIE) serie_numero, s.NUM_AUTO num_auto, TRIM(tr.NOME) transacao_nome,
		TRIM(v.NOME) vendedor_nome FROM ${PRI()}.cad_mdfe m LEFT JOIN ${PRI()}.series s ON s.CODIGO = m.serie
		LEFT JOIN ${PRI()}.transacoes tr ON tr.FILIAL = m.filial AND tr.CODIGO = m.transacao
		LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = m.vendedor WHERE m.codigo = :codigo`, { codigo });
	if (!m) throw new ErroCadastroMdfe(404, `MDF-e ${id} não encontrado.`);
	if (!(await filialLiberada(m.filial))) throw new ErroCadastroMdfe(404, `MDF-e ${id} não encontrado.`);
	const opcional = (promessa) => promessa.catch(() => []);
	const [condutores, ciots, docs, trajeto, seguros, descarga, pagamentos] = await Promise.all([
		consultar(`SELECT TRIM(c.nome) nome, TRIM(c.cpfcnpj) cpf, (SELECT v.CODIGO FROM ${PUB()}.cad_vend v WHERE v.NOME = c.nome LIMIT 1) codigo
			FROM ${PRI()}.cad_mdfe_condutor c WHERE c.codigo_mdfe = :codigo ORDER BY c.codigo`, { codigo }),
		consultar(`SELECT TRIM(reponsavel) responsavel, TRIM(cpfcnpj) cpf_cnpj, TRIM(numero) numero FROM ${PRI()}.cad_mdfe_ciot WHERE codigo_mdfe = :codigo ORDER BY codigo`, { codigo }),
		consultar(`SELECT x.tipo_doc tipo, x.chave_mvto codigo, TRIM(x.chave_acesso) chave,
			IF(x.tipo_doc = 'CTE', c.NUMERO_CTE, nf.NUMERO_NF) numero, IF(x.tipo_doc = 'CTE', TRIM(sc.NOME), TRIM(sn.NOME)) serie,
			IF(x.tipo_doc = 'CTE', TRIM(clc.NOME), IF(nf.CLI_FOR = 'F', TRIM(f.RAZAO_SOCIAL), TRIM(cln.NOME))) nome,
			IF(x.tipo_doc = 'CTE', c.TOTAL_PRESTACAO_SERVICO, nf.TOTAL_NF) total
			FROM ${PRI()}.cad_mdfe_xml x
			LEFT JOIN ${PRI()}.cad_nf nf ON x.tipo_doc = 'NFE' AND x.chave_mvto > 0 AND nf.CODIGO = x.chave_mvto
			LEFT JOIN ${PRI()}.series sn ON sn.CODIGO = nf.SERIE
			LEFT JOIN ${PUB()}.cad_clie cln ON nf.CLI_FOR <> 'F' AND cln.CODIGO = nf.CODIGO_CLI_FOR
			LEFT JOIN ${PUB()}.cad_forn f ON nf.CLI_FOR = 'F' AND f.CODIGO = nf.CODIGO_CLI_FOR
			LEFT JOIN ${PRI()}.cad_cte c ON x.tipo_doc = 'CTE' AND x.chave_mvto > 0 AND c.ID_CTE = x.chave_mvto
			LEFT JOIN ${PRI()}.series sc ON sc.CODIGO = c.LIG_ID_SERIE
			LEFT JOIN ${PUB()}.cad_clie clc ON clc.CODIGO = c.LIG_ID_TOMADOR
			WHERE x.codigo_mdfe = :codigo ORDER BY x.codigo`, { codigo }),
		consultar(`SELECT e.SIGLA uf FROM ${PRI()}.cad_mdfe_trajeto t JOIN ${PUB()}.estados e ON e.CODIGO = t.codigo_uf WHERE t.codigo_mdfe = :codigo ORDER BY t.codigo`, { codigo }),
		est.seguros ? opcional(consultar(`SELECT ms.ID_SEGURADORA seguradora, TRIM(ms.APOLICE) apolice, TRIM(ms.AVERBACAO) averbacao, TRIM(s.NOME) nome, TRIM(s.CNPJ) cnpj
			FROM ${PRI()}.mdfe_seguros ms LEFT JOIN ${PRI()}.seguradora s ON s.ID = ms.ID_SEGURADORA WHERE ms.CODIGO_MDFE = :codigo ORDER BY ms.ID`, { codigo })) : [],
		est.munDescarga ? opcional(consultar(`SELECT CODIGO_MUNICIPIO ibge FROM ${PRI()}.cad_mdfe_mun_descarga WHERE CODIGO_MDFE = :codigo ORDER BY ID`, { codigo })) : [],
		// Falha de leitura sobe: com a lista vazia por engano, gravar o formulário apagaria os pagamentos
		est.pagamento ? pagamentoFrete.ler(consultar, codigo) : [],
	]);
	const municipiosGravados = await nomesMunicipios([m.municipio_carregamento, m.municipio_descarregamento, ...descarga.map((d) => d.ibge)]);
	const nomeMunicipio = (c) => (municipiosGravados.get(n(c)) || {}).nome || '';
	const temReboque = String(m.possui_reboque) === '1' && tx(m.reboque_placa).replace(/[-\s]/g, '') !== '';
	const situacao = tx(m.situacao_mdfe);
	const editavel = t.EDITAVEIS.includes(situacao) && !(n(m.protocolo_mdfe) > 0);
	const codigoDe = (valor, mapa, padrao) => {
		const c = tx(valor).padStart(2, '0');
		return (mapa.nomes || mapa)[c] ? c : padrao;
	};
	const doc = (v) => tx(v);
	return {
		codigo: helper.verificarCodificarPk(m.codigo),
		editavel,
		situacao,
		motivo_bloqueio: editavel ? '' : 'Só é possível alterar MDF-e não transmitido ou rejeitado, sem protocolo na SEFAZ.',
		filial: n(m.filial), transacao: n(m.transacao), transacao_nome: m.transacao_nome || '', serie: n(m.serie),
		serie_texto: `${m.serie_nome || ''}${m.serie_numero ? ` - série ${m.serie_numero}` : ''}`, numeracao: tx(m.num_auto) || '0', numero: n(m.numero_mdfe),
		data_emissao: String(m.data_emissao instanceof Date ? m.data_emissao.toISOString() : m.data_emissao || '').slice(0, 10),
		vendedor: n(m.vendedor), vendedor_nome: m.vendedor_nome || '',
		emitente: tx(m.tipo_emitente), transportador: tx(m.tipo_transportador), unidade_carga: tx(m.unidade_carga), modal: tx(m.tipo_transporte),
		rntrc: r.digitos(m.info_rodo_rntrc), codigo_porto: tx(m.info_rodo_codigo_agen_porto),
		carregamento: { uf: tx(m.uf_carregamento), municipio: n(m.municipio_carregamento), municipio_nome: nomeMunicipio(m.municipio_carregamento), cep: r.cep(m.CEP_CARREGAMENTO) },
		descarregamento: { uf: tx(m.uf_descarregamento), municipio: n(m.municipio_descarregamento), municipio_nome: nomeMunicipio(m.municipio_descarregamento), cep: r.cep(m.CEP_DESCARREGAMENTO) },
		carga_fracionada: tx(m.CARGA_FRACIONADA) === 'S',
		municipios_descarga: descarga.map((d) => ({ ibge: n(d.ibge), nome: nomeMunicipio(d.ibge) })),
		trajeto: trajeto.map((x) => x.uf),
		veiculo: {
			placa: tx(m.veiculo_placa), uf: tx(m.veiculo_uf), renavam: r.digitos(m.veiculo_renavan), tara: Number(m.veiculo_tara) || 0, peso: Number(m.veiculo_peso_kg) || 0,
			carroceria: codigoDe(m.info_rodo_tipo_carroceria, t.CARROCERIAS, '00'), rodado: codigoDe(m.info_rodo_tipo_rodado, t.RODADOS, ''),
			eixos: t.EIXOS.nomes[tx(m.QUANTIDADE_EIXOS_VEICULO)] ? tx(m.QUANTIDADE_EIXOS_VEICULO) : 'NENHUM', lacre: tx(m.numero_lacre),
			proprio: tx(m.veiculo_pertence_emissor) !== 'N',
			proprietario: {
				nome: tx(m.veiculo_pertence_emissor_razao), cpf_cnpj: doc(m.veiculo_pertence_emissor_cpfcnpj), ie: tx(m.veiculo_pertence_emissor_inscricao),
				rntrc: r.digitos(m.veiculo_pertence_emissor_rntrc), uf: tx(m.veiculo_pertence_emissor_uf_veiculo), tipo: t.PROPRIETARIOS[tx(m.veiculo_pertence_emissor_tipo_proprietario)] ? tx(m.veiculo_pertence_emissor_tipo_proprietario) : '1',
			},
		},
		reboque: temReboque ? {
			placa: tx(m.reboque_placa), uf: tx(m.reboque_uf), renavam: r.digitos(m.reboque_renavan), tara: Number(m.reboque_tara) || 0, capacidade: Number(m.reboque_capacidade) || 0,
			carroceria: codigoDe(m.reboque_tipo_carroceria, t.CARROCERIAS, '00'), proprio: tx(m.reboque_proprietario).toUpperCase() === 'SIM',
			proprietario: {
				nome: tx(m.reboque_proprietario_razao), cpf_cnpj: doc(m.reboque_proprietario_cpfcnpj), ie: tx(m.reboque_proprietario_inscricao),
				rntrc: r.digitos(m.reboque_proprietario_rntrc), uf: tx(m.reboque_proprietario_uf), tipo: t.PROPRIETARIOS[tx(m.reboque_proprietario_tipo_proprietario)] ? tx(m.reboque_proprietario_tipo_proprietario) : '1',
			},
		} : null,
		pedagio: {
			fornecedor: r.digitos(m.vale_padagio_cnpj_fornecedor), responsavel: tx(m.vale_padagio_resp_pagamento),
			comprovante: n(m.vale_padagio_numero_comprovante) ? String(m.vale_padagio_numero_comprovante) : '', valor: Number(m.vale_padagio_valor) || 0,
		},
		seguro_responsavel: t.RESPONSAVEIS_SEGURO[tx(m.responsavel_seguro)] ? tx(m.responsavel_seguro) : '1',
		seguros: seguros.map((s) => ({ seguradora: n(s.seguradora), nome: s.nome || '', cnpj: s.cnpj || '', apolice: s.apolice || '', averbacao: s.averbacao || '' })),
		condutores: condutores.map((c) => ({ codigo: n(c.codigo), nome: c.nome || '', cpf: c.cpf || '' })),
		ciots: ciots.map((c) => ({ numero: c.numero || '', responsavel: c.responsavel || '', cpf_cnpj: c.cpf_cnpj || '' })),
		pagamentos,
		documentos: docs.map((d) => ({
			tipo: d.tipo, codigo: n(d.codigo), chave: r.digitos(d.chave), numero: n(d.numero), serie: d.serie || '', nome: n(d.codigo) ? d.nome || '' : 'Documento de terceiro',
			total: Number(d.total) || 0,
		})),
		carga: {
			valor: Number(m.total_valor_total_carga) || 0, peso: Number(m.total_peso_bruto) || 0, unidade: t.UNIDADES_PESO[tx(m.total_unidade)] ? tx(m.total_unidade) : '01',
			tipo: t.TIPOS_CARGA.nomes[tx(m.TIPO_CARGA_PRODUTO_PREDOMINANTE)] ? tx(m.TIPO_CARGA_PRODUTO_PREDOMINANTE) : '05',
			produto: tx(m.NOME_PRODUTO_PREDOMINANTE), ncm: r.digitos(m.NCM_PRODUTO_PREDOMINANTE),
		},
		contratante: { nome: tx(m.NOME_CONTRATANTE), documento: tx(m.CPF_CNPJ_CONTRATANTE) },
		observacoes: tx(m.Observacoes),
		dados_adicionais: [m.dados1, m.dados2, m.dados3, m.dados4, m.dados5].map(tx),
	};
}

module.exports = {
	ErroCadastroMdfe, estrutura, empresas, opcoes, empresa, municipios, documento, veiculo, condutor, seguradoras, nomesMunicipios, codigosUf, paraEdicao, codigoReal,
};
