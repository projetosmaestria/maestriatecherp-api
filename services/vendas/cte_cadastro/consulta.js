const b = require('../../financeiro/baixa/banco');
const colunas = require('../nota_saida_nucleo/colunas');
const transacoesVendedor = require('../../fiscal/tributacao/transacao_venda');
const mdfe = require('../mdfe_cadastro/consulta');
const { documentoFormatado, placaLimpa, chaveValida } = require('../mdfe_cadastro/regras');
const { cpfCnpj } = require('../mdfe_cadastro/regras');
const { unidadeDaCarga } = require('../../fiscal/sysnf/cte_payload');
const { titulosDoCte } = require('../../fiscal/sysnf/cte_cancelado');
const parcelasSaida = require('../nota_saida/regras');
const { lerNfe, lerCte, ehCte } = require('./origem');
const referencia = require('./referencia');
const t = require('./tabelas');
const r = require('./regras');
const travaFiscal = require('../../contabil/fechamento_fiscal/trava_documentos');

/*
 * Leituras do cadastro de CT-e (SAX desktop: u_cadastroCTE.pas): opções da tela, dados da empresa, CFOP da prestação, partes
 * (clientes e fornecedores), nota do SAX e XML da NF-e para começar o CT-e, parcelas pela forma de pagamento e o CT-e
 * gravado no formato da tela.
 */

class ErroCadastroCte extends Error {
	constructor(status, mensagem, detalhes = {}) {
		super(mensagem);
		this.status = status;
		this.detalhes = detalhes;
	}
}

const PRI = () => b.PRI();
const PUB = () => b.PUB();
const FIN = () => b.FIN();
const n = (v) => Number(v) || 0;
const tx = (v) => String(v ?? '').trim();
const data = (v) => {
	const s = v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v || '').slice(0, 10);
	return r.dataIso(s);
};

/** O banco precisa ter o CT-e e a marca da transação que o gera (bancos antigos não têm). */
async function exigirEstrutura(tr = null) {
	let transacoes;
	try {
		await colunas.colunas(b.PRI, 'cad_cte', tr);
		transacoes = await colunas.colunas(b.PRI, 'transacoes', tr);
	} catch (e) { transacoes = null; }
	if (!transacoes || !transacoes.has('GERAR_CTE')) throw new ErroCadastroCte(409, 'O banco desta empresa não tem o cadastro de CT-e. Atualize o banco pelo MaestriaTech desktop e tente de novo.');
}

/* ---------- opções e empresa ---------- */

/** Listas da tela, empresas liberadas e o vendedor padrão (parâmetro VENDEDOR_PRINC, como no desktop). */
async function opcoes({ condicaoEmpresas, usuario }) {
	await exigirEstrutura();
	const [empresas, param, formas, tipos] = await Promise.all([
		mdfe.empresas(condicaoEmpresas),
		b.consultar(`SELECT VENDEDOR_PRINC v FROM ${PRI()}.parametros LIMIT 1`).catch(() => []),
		b.consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) nome FROM ${PUB()}.cad_fpgt WHERE ATIVO = 'S' ORDER BY DESCRICAO`),
		b.consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${FIN()}.tip_rece WHERE ATIVO = 'S' ORDER BY NOME`),
	]);
	return {
		tipos: t.opcoes(t.TIPOS_CTE), servicos: t.opcoes(t.TIPOS_SERVICO), servicos_com_anterior: t.COM_ANTERIOR,
		empresas, ufs: t.UFS, tomadores: t.opcoes(t.TOMADORES), contribuintes: t.opcoes(t.CONTRIBUINTES), fretes: t.opcoes(t.FRETES), csts: t.opcoes(t.CSTS),
		csts_com_valor: t.CST_COM_VALOR, unidades: t.opcoes(t.UNIDADES), tipos_medida: t.TIPOS_MEDIDA, documentos: t.opcoes(t.DOCUMENTOS),
		formas_pagamento: formas.map((f) => ({ codigo: n(f.codigo), nome: f.nome })), tipos_recebimento: tipos.map((x) => ({ codigo: n(x.codigo), nome: x.nome })),
		vendedor_padrao: ['L', 'O'].includes(tx(param[0] && param[0].v)) ? usuario : null, limites: t.LIMITES,
	};
}

/** Transação que emite CT-e: saída, de venda e marcada "Gera CT-e". */
const TRANSACAO_CTE = `tr.ENT_SAI = 'S' AND tr.TIPO = 'V' AND tr.GERAR_CTE = 'S'`;

/** Dados da empresa: transações e séries de CT-e, RNTRC, cidade, CST padrão e o cadastro dela como cliente (o emitente). */
async function empresa(filial, { req, transacaoAtual = 0 } = {}) {
	await exigirEstrutura();
	const [emp] = await b.consultar(`SELECT e.FILIAL filial, TRIM(e.ESTADO) uf, e.COD_CIDADE_IBGE municipio, TRIM(e.CNPJ) cnpj, TRIM(e.REGIME_TRIBUT) regime
		FROM ${PRI()}.empresas e WHERE e.FILIAL = :filial AND e.SITUACAO = 'A'`, { filial });
	if (!emp) throw new ErroCadastroCte(404, `Empresa ${filial} não encontrada ou inativa.`);
	const liberadas = await transacoesVendedor.liberadasAoVendedor(req, filial);
	const [transacoes, rntrc, cliente] = await Promise.all([
		b.consultar(`SELECT tr.CODIGO codigo, TRIM(tr.NOME) nome, tr.GERA_FINANCEIRO financeiro, tr.CENTRO_CUSTO plano, COALESCE(tr.ATIVA, 'S') ativa,
			CONCAT_WS(',', tr.SERIE1, tr.SERIE2, tr.SERIE3, tr.SERIE4, tr.SERIE5) series FROM ${PRI()}.transacoes tr
			WHERE tr.FILIAL = :filial AND ((${TRANSACAO_CTE} AND COALESCE(tr.ATIVA, 'S') <> 'N') OR tr.CODIGO = :atual) ORDER BY tr.NOME`, { filial, atual: transacaoAtual }),
		b.consultar(`SELECT TRIM(RNTRC) rntrc FROM ${PRI()}.param_cte WHERE FILIAL = :filial LIMIT 1`, { filial }).catch(() => []),
		clientePorDocumento(emp.cnpj),
	]);
	const visiveis = transacoes.filter((x) => !liberadas || liberadas.includes(n(x.codigo)) || n(x.codigo) === n(transacaoAtual));
	const codigos = [...new Set(visiveis.flatMap((x) => String(x.series || '').split(',').map(n)).filter(Boolean))];
	const series = codigos.length ? await b.consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(SERIE) serie, NUM_AUTO num_auto, ULT_NF ult FROM ${PRI()}.series
		WHERE CODIGO IN (:codigos) AND MOD_SINTEGRA = '57' AND ORIGEM <> 'T'`, { codigos }) : [];
	const porCodigo = new Map(series.map((s) => [n(s.codigo), s]));
	const numeroRntrc = r.digitos(rntrc[0] && rntrc[0].rntrc);
	return {
		filial: n(emp.filial), uf: emp.uf || '', municipio: n(emp.municipio), rntrc: numeroRntrc.length === 8 && !/^0+$/.test(numeroRntrc) ? numeroRntrc : '',
		cst_padrao: tx(emp.regime) === 'S' ? 99 : 0, cliente: cliente ? await parte('cliente', cliente) : null,
		transacoes: visiveis.map((x) => ({
			codigo: n(x.codigo), nome: x.nome, gera_financeiro: tx(x.financeiro) === 'S',
			series: String(x.series || '').split(',').map(n).filter((c) => porCodigo.has(c)).map((c) => {
				const s = porCodigo.get(c);
				return { codigo: c, texto: `${s.nome}${s.serie ? ` - série ${s.serie}` : ''}`, numeracao: tx(s.num_auto) || '0', proximo: n(s.ult) + 1 };
			}),
		})).filter((x) => x.series.length || x.codigo === n(transacaoAtual)),
	};
}

/** CFOP da transação que servem para a prestação (regras_cfop), já com o primeiro dígito. */
async function cfops({ filial, transacao, ufInicio, ufFim }, tr = null) {
	if (!t.UFS.includes(ufInicio) || !t.UFS.includes(ufFim)) return [];
	const [x] = await b.consultar(`SELECT CONCAT_WS(',', CFOP01, CFOP02, CFOP03, CFOP04, CFOP05, CFOP06, CFOP07, CFOP08) regras FROM ${PRI()}.transacoes
		WHERE FILIAL = :filial AND CODIGO = :transacao`, { filial, transacao }, tr);
	const regras = [...new Set(String((x && x.regras) || '').split(',').map(n).filter(Boolean))];
	if (!regras.length) return [];
	const [emp] = await b.consultar(`SELECT TRIM(ESTADO) uf FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial }, tr);
	const linhas = await b.consultar(`SELECT TRIM(CFOP) cfop, TRIM(DESCRICAO) descricao FROM ${PUB()}.regras_cfop WHERE CODIGO IN (:regras) AND DOMINIO IN ('*', :dominio)
		ORDER BY ENT_SAI DESC, DOMINIO DESC, CFOP`, { regras, dominio: r.dominioCfop(ufInicio, ufFim) }, tr);
	const prefixo = r.prefixoCfop(ufInicio, ufFim);
	const vistos = new Set();
	return linhas.map((l) => ({ codigo: `${prefixo}.${l.cfop}`, descricao: l.descricao || '' }))
		.filter((l) => l.codigo.length === 5 && !vistos.has(l.codigo) && vistos.add(l.codigo))
		// x932 é só da prestação iniciada fora da UF do emitente
		.filter((l) => !(r.cfopForaDaUf(l.codigo) && emp && emp.uf === ufInicio));
}

/* ---------- partes ---------- */

/** Código do cliente com o CNPJ/CPF (ativo primeiro), ou 0. */
async function clientePorDocumento(documento, tr = null) {
	const d = r.digitos(documento);
	if (d.length !== 11 && d.length !== 14) return 0;
	const [c] = await b.consultar(`SELECT CODIGO codigo FROM ${PUB()}.cad_clie WHERE CPF IN (:formas) ORDER BY (COALESCE(ATIVO, 'S') = 'N'), CODIGO LIMIT 1`,
		{ formas: [d, documentoFormatado(d)] }, tr);
	return c ? n(c.codigo) : 0;
}

/** Código do fornecedor com o CNPJ/CPF, ou 0. */
async function fornecedorPorDocumento(documento, tr = null) {
	const d = r.digitos(documento);
	if (d.length !== 11 && d.length !== 14) return 0;
	const [f] = await b.consultar(`SELECT CODIGO codigo FROM ${PUB()}.cad_forn WHERE CNPJ IN (:formas) ORDER BY (COALESCE(ATIVO, 'S') = 'N'), CODIGO LIMIT 1`, { formas: [d, documentoFormatado(d)] }, tr);
	return f ? n(f.codigo) : 0;
}

/** Nome, IE e UF de quem emitiu o CT-e anterior, pelo cadastro de fornecedores ou de clientes (vazios quando não há). */
async function emissorDoCadastro(cnpj, tr = null) {
	const fornecedor = await fornecedorPorDocumento(cnpj, tr);
	const cliente = fornecedor ? 0 : await clientePorDocumento(cnpj, tr);
	if (!fornecedor && !cliente) return null;
	const p = await parte(fornecedor ? 'fornecedor' : 'cliente', fornecedor || cliente, tr);
	return { nome: p.nome, ie: p.ie, uf: p.uf };
}

/** Cliente (remetente, destinatário, tomador "outros") ou fornecedor (expedidor, recebedor) com o que o CT-e usa. */
async function parte(tipo, codigo, tr = null) {
	const fornecedor = tipo === 'fornecedor';
	const [p] = await b.consultar(fornecedor
		? `SELECT f.CODIGO codigo, TRIM(COALESCE(NULLIF(TRIM(f.RAZAO_SOCIAL), ''), f.NOME_FANTASIA)) nome, TRIM(f.CNPJ) documento, TRIM(f.INSCRICAO) ie, TRIM(f.ESTADO) uf, f.COD_CIDADE_IBGE municipio
			FROM ${PUB()}.cad_forn f WHERE f.CODIGO = :codigo`
		: `SELECT c.CODIGO codigo, TRIM(COALESCE(NULLIF(TRIM(c.NOME), ''), c.APELIDO)) nome, TRIM(c.CPF) documento, TRIM(c.RG) ie, TRIM(c.ESTADO) uf, c.COD_CIDADE_IBGE municipio, c.CONTRIB contrib,
			c.FORMA_PAGAMENTO_PADRAO_ID forma, c.TIPO_RECEBIMENTO_PADRAO_ID tipo_recebimento, c.VENDEDOR vendedor FROM ${PUB()}.cad_clie c WHERE c.CODIGO = :codigo`, { codigo: n(codigo) }, tr);
	if (!p) throw new ErroCadastroCte(404, `${fornecedor ? 'Fornecedor' : 'Cliente'} ${n(codigo)} não encontrado.`);
	const documento = cpfCnpj(p.documento);
	const municipio = n(p.municipio);
	const nomes = municipio ? await mdfe.nomesMunicipios([municipio], tr) : new Map();
	const pendencias = [];
	if (!documento) pendencias.push('CPF/CNPJ inválido');
	if (!nomes.has(municipio)) pendencias.push('sem a cidade (código IBGE)');
	const base = {
		codigo: n(p.codigo), nome: p.nome || '', documento: documento ? documentoFormatado(documento) : tx(p.documento), ie: documento.length === 14 ? p.ie || '' : '', uf: p.uf || '',
		municipio, municipio_nome: (nomes.get(municipio) || {}).nome || '', pendencias,
	};
	if (fornecedor) return { ...base, cliente: documento ? await clientePorDocumento(documento, tr) : 0 };
	return {
		...base, contribuinte: r.contribuinteSugerido({ contrib: p.contrib, ie: p.ie }), forma_pagamento: n(p.forma), tipo_recebimento: n(p.tipo_recebimento), vendedor: n(p.vendedor),
	};
}

/** Código (cad_clie) de quem paga o frete. Expedidor e recebedor são fornecedores: precisam existir também como cliente. */
async function resolverTomador(d, tr = null) {
	const papel = d.tomador.papel;
	if (papel === '4') return d.tomador.cliente;
	if (papel === '0') return d.remetente;
	if (papel === '3') return d.destinatario;
	const nome = t.TOMADORES[papel].toLowerCase();
	const p = await parte('fornecedor', papel === '1' ? d.expedidor : d.recebedor, tr);
	if (!p.cliente) throw new ErroCadastroCte(422, `O tomador é o ${nome} (${p.nome}), mas ele não está cadastrado como cliente. Cadastre-o em Clientes com o mesmo CNPJ/CPF para gerar o recebimento.`);
	return p.cliente;
}

/* ---------- origem: nota do SAX ou XML ---------- */

/** Nota de saída do SAX para começar o CT-e ou acrescentar um documento. A empresa da nota tem de estar liberada. */
async function nota(codigo, { filialLiberada }, tr = null) {
	const [nf] = await b.consultar(`SELECT nf.CODIGO codigo, nf.FILIAL filial, nf.NUMERO_NF numero, TRIM(nf.CHAVE_NFE) chave, nf.DATA_EMISSAO emissao, nf.TOTAL_NF total, nf.TOTAL_PRODUTOS produtos,
		nf.CLI_FOR cli_for, nf.CODIGO_CLI_FOR parceiro, nf.CANCELADA cancelada, nf.FRETE frete, nf.PESO_BRUTO peso_bruto, nf.PESO_LIQUIDO peso_liquido, nf.QUANTIDADE volumes, nf.VEICULO veiculo,
		TRIM(e.CNPJ) emit_cnpj, TRIM(e.RAZAO_SOCIAL) emit_nome, TRIM(e.INSCRICAO) emit_ie, TRIM(e.ESTADO) emit_uf, e.COD_CIDADE_IBGE emit_municipio,
		(SELECT TRIM(ve.PLACA) FROM ${PUB()}.cad_veic ve WHERE ve.CODIGO = nf.VEICULO) placa
		FROM ${PRI()}.cad_nf nf JOIN ${PRI()}.empresas e ON e.FILIAL = nf.FILIAL WHERE nf.CODIGO = :codigo`, { codigo }, tr);
	if (!nf || !(await filialLiberada(n(nf.filial)))) throw new ErroCadastroCte(404, 'Nota não encontrada.');
	const rotulo = `A nota ${nf.numero}`;
	if (nf.cancelada === 'S') throw new ErroCadastroCte(422, `${rotulo} está cancelada.`);
	if (!chaveValida(r.digitos(nf.chave))) throw new ErroCadastroCte(422, `${rotulo} não tem chave de acesso: transmita a nota antes de gerar o CT-e.`);
	const itens = await b.consultar(`SELECT m.UNIDADE unidade, SUM(m.QUANTIDADE) quantidade FROM ${PRI()}.mvto_produtos m WHERE m.CHAVE_MVTO = :codigo GROUP BY m.UNIDADE`, { codigo }, tr);
	const [principal] = await b.consultar(`SELECT TRIM(p.DESCRICAO) nome FROM ${PRI()}.mvto_produtos m JOIN ${PUB()}.cad_prod p ON p.CODIGO = m.PRODUTO
		WHERE m.CHAVE_MVTO = :codigo ORDER BY m.TOTAL DESC LIMIT 1`, { codigo }, tr);
	const remetente = await clientePorDocumento(nf.emit_cnpj, tr);
	const ehCliente = nf.cli_for !== 'F';
	const destinatario = ehCliente && n(nf.parceiro) ? n(nf.parceiro) : ehCliente ? 0 : (await parte('fornecedor', nf.parceiro, tr)).cliente;
	const avisos = [];
	if (!remetente) avisos.push(`A empresa que emitiu a nota (CNPJ ${nf.emit_cnpj}) não está cadastrada como cliente: cadastre-a para usá-la como remetente.`);
	if (!destinatario) avisos.push('O destinatário da nota não está cadastrado como cliente: escolha o destinatário.');
	const partes = { remetente: remetente ? await parte('cliente', remetente, tr) : null, destinatario: destinatario ? await parte('cliente', destinatario, tr) : null };
	const peso = n(nf.peso_bruto) || n(nf.peso_liquido);
	const carga = [
		...(peso ? [{ quantidade: r.arred(peso, 4), unidade: 'KG', unidade_original: 'KG', tipo_medida: n(nf.peso_bruto) ? 'PESO BRUTO' : 'PESO LIQUIDO' }] : []),
		...(n(nf.volumes) ? [{ quantidade: r.arred(nf.volumes, 4), unidade: 'UNIDADE', unidade_original: 'VOL', tipo_medida: 'VOLUMES' }] : []),
	];
	return {
		documento: {
			nota: n(nf.codigo), tipo: 'NFE', chave: r.digitos(nf.chave), numero: String(n(nf.numero)), data_emissao: data(nf.emissao), total: r.arred(nf.total),
			emissor: { nome: tx(nf.emit_nome), cnpj: r.digitos(nf.emit_cnpj), ie: tx(nf.emit_ie), uf: tx(nf.emit_uf) },
		},
		...partes,
		inicio: { uf: tx(nf.emit_uf), municipio: n(nf.emit_municipio) }, fim: partes.destinatario ? { uf: partes.destinatario.uf, municipio: partes.destinatario.municipio } : null,
		tomador: r.tomadorDoFrete(nf.frete), frete: t.FRETES[tx(nf.frete)] ? tx(nf.frete) : 'S', veiculo: nf.placa ? n(nf.veiculo) : 0, veiculo_placa: nf.placa || '',
		carga: { valor: r.arred(nf.produtos), produto: r.texto(principal && principal.nome, 60), itens: carga.length ? carga : r.agruparCarga(itens) }, avisos,
	};
}

/**
 * XML do CT-e anterior: remetente, destinatário, NF-e e carga são os dele, e o tomador é a transportadora que o emitiu.
 *   subcontratação (1)                 percurso, expedidor e recebedor do próprio CT-e (rejeição 832: mesmas cidades)
 *   redespacho (2)                     a carga sai de onde a outra transportadora entregou (recebedor) até o destinatário
 *   redespacho intermediário (3)       o mesmo, com o término escolhido pelo usuário e sem as NF-e
 * O desktop lê o expedidor e o recebedor no lugar errado do XML e, na subcontratação, põe o remetente como destinatário.
 */
async function xmlDoCte(conteudo, servico) {
	let x;
	try { x = lerCte(conteudo); } catch (e) { throw new ErroCadastroCte(422, e.message); }
	if (!chaveValida(x.documento.chave)) throw new ErroCadastroCte(422, 'A chave de acesso do XML é inválida.');
	const serv = t.COM_ANTERIOR.includes(String(servico)) ? String(servico) : '1';
	const avisos = [];
	const achar = async (tipo, papel, p) => {
		if (!p) return null;
		const codigo = await (tipo === 'cliente' ? clientePorDocumento : fornecedorPorDocumento)(p.documento);
		if (!codigo) avisos.push(`O ${papel} ${p.nome} (${documentoFormatado(p.documento) || 'sem documento'}) não está cadastrado como ${tipo}: cadastre-o ou escolha outro.`);
		return codigo ? parte(tipo, codigo) : null;
	};
	const redespacho = serv !== '1';
	const remetente = await achar('cliente', 'remetente', x.remetente);
	const destinatario = await achar('cliente', 'destinatário', x.destinatario);
	const tomador = await achar('cliente', 'tomador (emissor do CT-e)', x.emitente);
	const expedidor = await achar('fornecedor', 'expedidor', redespacho ? x.emitente : x.expedidor);
	const recebedor = redespacho ? null : await achar('fornecedor', 'recebedor', x.recebedor);
	const local = (p) => (p && p.municipio ? { uf: p.uf, municipio: p.municipio } : null);
	if (redespacho && !x.recebedor) avisos.push('O CT-e anterior não tem recebedor: informe a cidade em que você pega a carga (início da prestação).');
	return {
		documento: x.documento, notas: serv === '3' ? [] : x.notas, servico: serv, remetente, destinatario, expedidor, recebedor, tomador: '4', tomador_cliente: tomador, frete: 'T',
		inicio: redespacho ? local(x.recebedor) : x.inicio, fim: serv === '1' ? x.fim : serv === '2' ? local(x.destinatario) : null,
		veiculo: 0, veiculo_placa: '', carga: x.carga, importou_xml: true, avisos,
	};
}

/** XML da NF-e: o mesmo formato de `nota`, com as partes achadas no cadastro pelo CNPJ/CPF. O do CT-e vai por xmlDoCte. */
async function xml(conteudo, { servico = '' } = {}) {
	if (ehCte(conteudo)) return xmlDoCte(conteudo, servico);
	let x;
	try { x = lerNfe(conteudo); } catch (e) { throw new ErroCadastroCte(422, e.message); }
	if (!chaveValida(x.documento.chave)) throw new ErroCadastroCte(422, 'A chave de acesso do XML é inválida.');
	const [remetente, destinatario] = await Promise.all([clientePorDocumento(x.emitente.documento), clientePorDocumento(x.destinatario.documento)]);
	const avisos = [];
	const falta = (papel, p) => avisos.push(`O ${papel} ${p.nome} (${documentoFormatado(p.documento) || 'sem documento'}) não está cadastrado como cliente: cadastre-o ou escolha outro.`);
	if (!remetente) falta('remetente', x.emitente);
	if (!destinatario) falta('destinatário', x.destinatario);
	const placa = placaLimpa(x.placa);
	const [veiculo] = placa ? await b.consultar(`SELECT CODIGO codigo FROM ${PUB()}.cad_veic WHERE REPLACE(PLACA, '-', '') = :placa LIMIT 1`, { placa }) : [];
	return {
		documento: x.documento, remetente: remetente ? await parte('cliente', remetente) : null, destinatario: destinatario ? await parte('cliente', destinatario) : null,
		inicio: { uf: x.emitente.uf, municipio: x.emitente.municipio }, fim: { uf: x.destinatario.uf, municipio: x.destinatario.municipio },
		tomador: x.tomador, frete: x.frete, veiculo: n(veiculo && veiculo.codigo), veiculo_placa: veiculo ? x.placa : '', carga: x.carga, importou_xml: true, avisos,
	};
}

/* ---------- parcelas ---------- */

/** Parcelas pela forma de pagamento do cadastro ou pela quantidade/dias/intervalo informados. */
async function parcelas({ total, base, forma = 0, quantidade = 1, dias = 0, intervalo = 30, tipo = 0 }) {
	const valor = r.arred(r.numero(total));
	if (!(valor > 0)) throw new ErroCadastroCte(422, 'Informe os serviços antes de gerar as parcelas.');
	if (!r.dataIso(base)) throw new ErroCadastroCte(422, 'Informe a data de emissão antes de gerar as parcelas.');
	let f = { NUM_PARCELAS: quantidade, DIAS_ENTRADA: dias, INTERVALO: intervalo };
	if (n(forma)) {
		[f] = await b.consultar(`SELECT NUM_PARCELAS, DIAS_ENTRADA, INTERVALO FROM ${PUB()}.cad_fpgt WHERE CODIGO = :forma`, { forma: n(forma) });
		if (!f) throw new ErroCadastroCte(404, 'Forma de pagamento não encontrada.');
	}
	const qtd = Math.max(1, n(f.NUM_PARCELAS));
	if (qtd > t.LIMITES.parcelas) throw new ErroCadastroCte(422, `São aceitas até ${t.LIMITES.parcelas} parcelas.`);
	return {
		forma: { parcelas: qtd, dias_primeira: n(f.DIAS_ENTRADA), intervalo: n(f.INTERVALO) },
		parcelas: parcelasSaida.parcelasDaForma({ total: valor, forma: { ...f, NUM_PARCELAS: qtd }, base: r.dataIso(base), tipo: n(tipo) }),
	};
}

/* ---------- CT-e gravado ---------- */

async function lerCabecalho(id, { filialLiberada }, tr = null) {
	const [c] = await b.consultar(`SELECT c.*, TRIM(s.NOME) serie_nome, TRIM(s.SERIE) serie_numero, s.NUM_AUTO num_auto, TRIM(tr.NOME) transacao_nome, TRIM(v.NOME) vendedor_nome,
		TRIM(m.NOME) motorista_nome, TRIM(ve.PLACA) veiculo_placa, TRIM(rg.DESCRICAO) regra_icms_nome
		FROM ${PRI()}.cad_cte c LEFT JOIN ${PRI()}.series s ON s.CODIGO = c.LIG_ID_SERIE LEFT JOIN ${PRI()}.transacoes tr ON tr.FILIAL = c.LIG_ID_FILIAL AND tr.CODIGO = c.LIG_ID_TRANSACAO
		LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = c.LIG_ID_VENDEDOR LEFT JOIN ${PUB()}.cad_vend m ON m.CODIGO = c.ID_MOTORISTA LEFT JOIN ${PUB()}.cad_veic ve ON ve.CODIGO = c.ID_VEICULO
		LEFT JOIN ${PRI()}.regra_icms_cte rg ON rg.ID = c.REGRA_ICMS_CTE_ID WHERE c.ID_CTE = :id AND c.ID_CTE <> 0`, { id }, tr);
	if (!c || !(await filialLiberada(n(c.LIG_ID_FILIAL)))) throw new ErroCadastroCte(404, 'CT-e não encontrado.');
	return c;
}

const parteOuNula = async (tipo, codigo) => {
	if (!n(codigo)) return null;
	try { return await parte(tipo, codigo); } catch (e) { if (e instanceof ErroCadastroCte) return { codigo: n(codigo), nome: 'Cadastro não encontrado', documento: '', uf: '', municipio: 0, municipio_nome: '', pendencias: ['cadastro excluído'] }; throw e; }
};

/** CT-e gravado no formato da tela, com `editavel` e o motivo quando não pode ser alterado. */
async function paraEdicao(id, ctx) {
	await exigirEstrutura();
	const c = await lerCabecalho(id, ctx);
	const [servicos, itens, documentos, parcelasGravadas, ibscbs, titulos, remetente, destinatario, expedidor, recebedor, tomador] = await Promise.all([
		b.consultar(`SELECT LIG_ID_SERVICO servico, TRIM(DESCRICAO) descricao, VALOR valor FROM ${PRI()}.cte_composicao_servico WHERE LIG_ID_CTE = :id ORDER BY ID`, { id }),
		b.consultar(`SELECT QUANTIDADE quantidade, TRIM(UNIDADE) unidade, TRIM(TIPO_MEDIDA) tipo_medida FROM ${PRI()}.cte_itens_carga WHERE LIG_ID_CTE = :id ORDER BY ID`, { id }),
		b.consultar(`SELECT LIG_ID_NOTA nota, TIPO_DOC tipo, TRIM(NUMERO_DOC) numero, TRIM(CHAVE_NFE) chave, DATA_EMISSAO emissao, TOTAL_NOTA total, TRIM(NOME_EMISSOR) nome, TRIM(CNPJ_EMISSOR) cnpj,
			TRIM(IE_EMISSOR) ie, TRIM(UF_EMISSOR) uf FROM ${PRI()}.cte_documentos_anexos WHERE LIG_ID_CTE = :id ORDER BY ID`, { id }),
		b.consultar(`SELECT p.PARCELA parcela, p.VALOR valor, p.DATA_VENCIMENTO vencimento, p.LIG_ID_TIPRECE tipo, p.LIG_CODIGO_CT_RECEB titulo, TRIM(x.NOME) tipo_nome FROM ${PRI()}.cte_parcelas p
			LEFT JOIN ${FIN()}.tip_rece x ON x.CODIGO = p.LIG_ID_TIPRECE WHERE p.LIG_ID_CTE = :id ORDER BY p.PARCELA, p.ID`, { id }),
		b.consultar(`SELECT i.*, TRIM(g.DESCRICAO) regra_nome FROM ${PRI()}.cte_ibscbs i LEFT JOIN ${PRI()}.regra_ibscbs g ON g.ID = i.REGRA_IBSCBS_ID WHERE i.CTE_ID = :id ORDER BY i.ID DESC LIMIT 1`, { id }).catch(() => []),
		titulosDoCte(id),
		parteOuNula('cliente', c.ID_REMETENTE), parteOuNula('cliente', c.ID_DESTINATARIO_CLIENTE), parteOuNula('fornecedor', c.ID_EXPEDIDOR), parteOuNula('fornecedor', c.ID_RECEBEDOR),
		parteOuNula('cliente', c.LIG_ID_TOMADOR),
	]);
	const tipo = String(c.TIPO_CTE);
	const origem = await referencia.resumo(await referencia.codigoDaReferencia(id, tipo));
	const municipios = await mdfe.nomesMunicipios([c.COD_MUN_ENVIO, c.COD_MUN_INI, c.COD_MUN_FIM]);
	const local = (uf, m) => ({ uf: tx(uf), municipio: n(m), municipio_nome: (municipios.get(n(m)) || {}).nome || '' });
	const mesFechado = (await travaFiscal.motivosCtes(id)).get(n(c.ID_CTE));
	const motivo = r.motivoBloqueio(c, titulos) || (mesFechado ? `CT-e de ${mesFechado}.` : '');
	const ib = ibscbs[0];
	return {
		tipo, servico: String(c.TIPO_SERV), modal: String(c.TIPO_MODAL), referencia: origem, observacao_substituicao: tx(c.OBS_SUBSTITUICAO), cancelada: tx(c.CANCELADA) === 'S',
		codigo: n(c.ID_CTE), editavel: !motivo, motivo_bloqueio: motivo, situacao: c.SITUACAO_CTE, ultimo_motivo: c.SITUACAO_CTE === 'R' ? tx(c.ULT_MOTIVO_CTE) : '',
		chave: r.digitos(c.CHAVE_CTE), filial: n(c.LIG_ID_FILIAL), transacao: n(c.LIG_ID_TRANSACAO), transacao_nome: c.transacao_nome || '', serie: n(c.LIG_ID_SERIE),
		serie_numero: c.serie_numero || '', serie_texto: `${c.serie_nome || ''}${c.serie_numero ? ` - série ${c.serie_numero}` : ''}`, numeracao: tx(c.num_auto) || '0', numero: n(c.NUMERO_CTE),
		data_emissao: data(c.DATA_EMISSAO), data_saida: data(c.DATA_SAIDA_ENTRADA), data_previsao: data(c.DATA_PREVISAO_ENTREGA),
		vendedor: n(c.LIG_ID_VENDEDOR), vendedor_nome: c.vendedor_nome || '', cfop: tx(c.CFOP),
		envio: local(c.UF_ENVIO, c.COD_MUN_ENVIO), inicio: local(c.UF_INI, c.COD_MUN_INI), fim: local(c.UF_FIM, c.COD_MUN_FIM),
		remetente, destinatario, expedidor, recebedor,
		tomador: { papel: tx(c.TOMADOR_RESPONSAVEL), cliente: tx(c.TOMADOR_RESPONSAVEL) === '4' ? tomador : null, nome: tomador ? tomador.nome : '', uf: tomador ? tomador.uf : '', contribuinte: tx(c.IND_IE_TOMADOR) },
		retira: tx(c.RETIRA) === 'S', modalidade_frete: tx(c.MODALIDADE_FRETE),
		servicos: servicos.map((x) => ({ servico: n(x.servico), descricao: x.descricao || '', valor: n(x.valor) })), total: n(c.TOTAL_PRESTACAO_SERVICO),
		documentos: documentos.filter((x) => !['SUB', 'ANU'].includes(x.tipo)).map((x) => ({
			nota: n(x.nota), tipo: x.tipo, chave: r.digitos(x.chave), numero: x.numero || '', data_emissao: data(x.emissao), total: n(x.total),
			emissor: { nome: x.nome || '', cnpj: r.digitos(x.cnpj), ie: x.ie || '', uf: x.uf || '' },
		})),
		carga: {
			valor: n(c.TOTAL_CARGA), produto: tx(c.PRODUTO_PREDOMINANTE), outras: tx(c.OUTRAS_CARAC_CARGA),
			itens: itens.map((x) => ({ quantidade: n(x.quantidade), unidade: unidadeDaCarga(x.unidade) || '', unidade_original: x.unidade || '', tipo_medida: x.tipo_medida || '' })),
		},
		rntrc: r.digitos(c.RNTRC), observacoes: tx(c.OBSERVACOES), importou_xml: tx(c.IMPORTOU_XML) === 'S',
		motorista: n(c.ID_MOTORISTA), motorista_nome: c.motorista_nome || '', veiculo: n(c.ID_VEICULO), veiculo_placa: c.veiculo_placa || '',
		impostos: {
			calcular: tx(c.TRIBUTOS) === 'S',
			icms: {
				regra: n(c.REGRA_ICMS_CTE_ID), regra_nome: c.regra_icms_nome || '', cst: n(c.COD_CST), base: n(c.VALOR_BC_ICMS), aliquota: n(c.ALIQ_ICMS), reducao: n(c.PERC_REDUCAO_BC),
				incidencia: n(c.ALIQUOTA_INCIDENCIA_ICMS) || 100, valor: n(c.VALOR_ICMS), beneficio: tx(c.CODIGO_BENEFICIO_FISCAL),
			},
			pis_cofins: {
				regra: n(c.REGRA_PIS_COFINS_ID), base: n(c.BASE_PIS_COFINS), aliq_pis: n(c.ALIQUOTA_PIS), aliq_cofins: n(c.ALIQUOTA_COFINS), valor_pis: n(c.VALOR_PIS), valor_cofins: n(c.VALOR_COFINS),
			},
			ibscbs: ib ? {
				regra: n(ib.REGRA_IBSCBS_ID), regra_nome: ib.regra_nome || '', cst: tx(ib.SITUACAO_TRIBUTARIA_IBSCBS), classificacao: tx(ib.CLASSIFICACAO_TRIBUTARIA_IBSCBS), base: n(ib.VALOR_BASE_CALCULO),
				ibs_estadual: n(ib.VALOR_IBS_ESTADUAL), ibs_municipal: n(ib.VALOR_IBS_MUNICIPAL), cbs: n(ib.VALOR_CBS),
			} : null,
		},
		parcelas: parcelasGravadas.map((x) => ({ parcela: n(x.parcela), valor: n(x.valor), vencimento: data(x.vencimento), tipo: n(x.tipo), tipo_nome: x.tipo_nome || '', titulo: n(x.titulo) })),
		forma: { parcelas: n(c.QTDE_PARCELAS), dias_primeira: n(c.DIAS_PRIMEIRA), intervalo: n(c.INTERVALO_PARCELAS) },
	};
}

/* ---------- CT-e de origem do complemento e do substituto ---------- */

const hojeIso = () => data(b.agora().data);

/** Confere o CT-e escolhido para complementar (1) ou substituir (3). Devolve { cte, problemas, avisos }. */
async function lerOrigem(tipo, codigo, { filialLiberada, menos = 0, transaction: tr = null }) {
	const cte = await paraEdicao(n(codigo), { filialLiberada });
	const usos = await referencia.usosDoCte(cte.codigo, { chave: cte.chave, menos, transaction: tr });
	const abertos = tipo === '3' ? (await titulosDoCte(cte.codigo, tr)).filter((x) => x.impede !== 'já foi recebido') : [];
	return { cte, problemas: referencia.impedimentos(tipo, cte, usos, hojeIso()), avisos: referencia.avisos(tipo, cte, abertos, hojeIso()) };
}

/** Dados do CT-e de origem para preencher a tela; 422 quando ele não pode ser usado. */
async function origem(tipo, codigo, { filialLiberada, menos = 0 } = {}) {
	if (!['1', '3'].includes(tipo)) throw new ErroCadastroCte(422, 'Escolha antes o tipo do CT-e: complemento de valores ou substituição.');
	const o = await lerOrigem(tipo, codigo, { filialLiberada, menos });
	if (o.problemas.length) throw new ErroCadastroCte(422, o.problemas.join('<br>'), { erros: o.problemas });
	return { ...o.cte, avisos: o.avisos, observacao_substituicao: tipo === '3' ? referencia.observacaoPadrao(o.cte) : '' };
}

module.exports = {
	lerOrigem, origem, fornecedorPorDocumento, emissorDoCadastro,
	ErroCadastroCte, exigirEstrutura, opcoes, empresa, municipios: mdfe.municipios, cfops, clientePorDocumento, parte, resolverTomador, nota, xml, parcelas, lerCabecalho, paraEdicao,
	TRANSACAO_CTE,
};
