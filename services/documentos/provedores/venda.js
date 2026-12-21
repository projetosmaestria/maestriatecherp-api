const { QueryTypes } = require('sequelize');
const { limpar: limparDocumento } = require('../../../utils/documentos'); // CPF/CNPJ com letras (CNPJ alfanumérico)
const db_principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const filiais = require('../../../utils/filiais_usuario');
const { colunasExistentes } = require('../../../utils/parametros_cliente');
const helper = require('../../../utils/helper.util');
const { tributosItem, aprovado, APROVADO_PRODUTO, APROVADO_SERVICO } = require('../tributos_item');
const extrasVenda = require('./venda_extras');
const freteVenda = require('./venda_frete');

/*
 * Modelos de documentos: dados de orçamento, pedido e contrato de venda (cad_orca e partes) para o motor.
 *
 * A leitura do registro é a do GET /pedidos_venda/:id (controllers/vendas/pedido_venda.js, read), chamada por dentro:
 * valem as mesmas regras (empresa/setor liberados, "ver de outros vendedores", consulta da fase — 404/403 iguais) e
 * os mesmos dados que a tela mostra. Para o contrato, o bloco "contrato" que o read já devolve (vigência, partes,
 * títulos). Aqui só se completam os dados que o documento precisa e a tela não (endereço completo do cliente, dados da
 * empresa, logomarca, referência/marca/NCM dos produtos, setor) e se calculam os totais como o desktop
 * (CadConfigImpressao: G4/G5 sem desconto, O3/O4 com desconto, H2/H3 total geral).
 *
 *   carregar(req, codigo)   { dados, registro, completar(texto) } ou lança ErroProvedor (status 403/404/422); completar
 *                           carrega o que é pesado (foto, estoque real) só se o texto do modelo usar
 *
 * As demais variáveis da impressão do desktop (veículo, vendedores, unidades, custos, composição, séries fixas...) vêm
 * de venda_extras.js.
 *   ficticio(tipo, req)     dados de exemplo (Cliente Exemplo Ltda...) para a prévia sem registro
 *   tipoDoRegistro(r)       'orcamento_venda' | 'pedido_venda' | 'contrato_venda' | null (OS e devolução ainda não)
 */

class ErroProvedor extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; this.extra = extra; }
}

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const n = (v) => Number(v) || 0;
const t = (v) => String(v === undefined || v === null ? '' : v).replace(/\0/g, '').trim();
const arred = (v) => Math.round(n(v) * 100) / 100;
const juntar = (partes, sep = ', ') => partes.map(t).filter(Boolean).join(sep);
const telefoneValido = (v) => (/^[\s()0-]*$/.test(t(v)) ? '' : t(v));
// cad_orca.FRETE é enum('C','F','T','R','D','S') (desktop: StrToFreteCompradorSax em FuncoesVendas.pas); os números são
// os da modalidade da NF-e, aceitos também
const FRETES = {
	C: 'Emitente', F: 'Destinatário', T: 'Terceiros', R: 'Próprio (emitente)', D: 'Próprio (destinatário)', S: 'Sem frete',
	0: 'Emitente', 1: 'Destinatário', 2: 'Terceiros', 3: 'Próprio (emitente)', 4: 'Próprio (destinatário)', 9: 'Sem frete',
};
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

function hoje() {
	const d = new Date();
	const p2 = (x) => String(x).padStart(2, '0');
	return { data: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`, hora: `${p2(d.getHours())}:${p2(d.getMinutes())}` };
}
const extensoHoje = (data) => {
	const [a, m, d] = data.split('-').map(Number);
	return `${d === 1 ? '1º' : d} de ${MESES[m - 1]} de ${a}`;
};
const diasEntre = (de, ate) => (de && ate ? Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86400000) : '');
/** Meses inteiros de vigência (o último dia conta: 01/01 a 31/12 = 12 meses). */
const mesesEntre = (de, ate) => {
	if (!de || !ate) return '';
	const fim = new Date(Date.parse(`${ate}T00:00:00Z`) + 86400000);
	const [a1, m1, d1] = de.split('-').map(Number);
	let meses = (fim.getUTCFullYear() - a1) * 12 + (fim.getUTCMonth() + 1 - m1);
	if (fim.getUTCDate() < d1) meses -= 1;
	return Math.max(meses, 0);
};

/** Tipo de modelo pelo registro (mesma divisão do desktop em uFuncoesImpressaoOrcamento: OV, PV, C). */
function tipoDoRegistro(r) {
	if (!r) return null;
	if (String(r.tipo) === '4') return 'contrato_venda';
	// OS em qualquer fase (o desktop usa TIPO_DOC 'OS' no orçamento e no pedido de OS) e devolução ('DV')
	if (String(r.tipo) === '3') return 'ordem_servico';
	if (String(r.tipo) === '5') return 'devolucao_venda';
	if (!['1', '2'].includes(String(r.tipo))) return null;
	return r.entidade === 'Pedido de venda' ? 'pedido_venda' : 'orcamento_venda';
}

/** Chama o GET /pedidos_venda/:id por dentro e devolve { status, corpo }. */
async function lerVenda(req, codigo) {
	const pedidoVenda = require('../../../controllers/vendas/pedido_venda');
	let status = 200;
	let corpo = null;
	const res = {
		status(s) { status = s; return this; },
		json(c) { corpo = c; return this; },
		send(c) { corpo = c; return this; },
		set() { return this; },
		get headersSent() { return corpo !== null; },
	};
	await pedidoVenda.read({ ...req, params: { id: String(codigo) }, query: {}, body: {}, userId: req.userId, supervisor: req.supervisor, restrito: req.restrito }, res);
	return { status, corpo };
}

/** Logomarca da empresa como data URI (LOGOMARCA ou LOGONFE, como GET /empresa/:id/logo). */
function mimeImagem(b) {
	if (!b || b.length < 4) return '';
	if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
	if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
	if (b[0] === 0x47 && b[1] === 0x49) return 'image/gif';
	if (b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp';
	return '';
}

const COLUNAS_EMPRESA = [
	['RAZAO_SOCIAL', 'TRIM(RAZAO_SOCIAL) razao_social'],
	['NOME_FANTASIA', 'TRIM(NOME_FANTASIA) nome_fantasia'],
	['NOME_REDUZ', 'TRIM(NOME_REDUZ) nome_reduz'],
	['CNPJ', 'TRIM(CNPJ) cnpj'],
	['INSCRICAO', 'TRIM(INSCRICAO) inscricao'],
	['ENDERECO', 'TRIM(ENDERECO) endereco'],
	['NUMERO', 'TRIM(NUMERO) numero'],
	['COMPLEMENTO', 'TRIM(COMPLEMENTO) complemento'],
	['BAIRRO', 'TRIM(BAIRRO) bairro'],
	['CIDADE', 'TRIM(CIDADE) cidade'],
	['ESTADO', 'TRIM(ESTADO) uf'],
	['CEP', 'TRIM(CEP) cep'],
	['TELEFONE', 'TRIM(TELEFONE) telefone'],
	['FAX', 'TRIM(FAX) fax'],
	['EMAIL', 'TRIM(EMAIL) email'],
	['SITE', 'TRIM(SITE) site'],
	['LOGOMARCA', 'LOGOMARCA'],
	['LOGONFE', 'LOGONFE'],
];

async function consultarEmpresa(filial) {
	const repl = { filial: n(filial) };
	const sqlCompleta = `SELECT FILIAL filial, ${COLUNAS_EMPRESA.map(([, expr]) => expr).join(', ')}
		FROM ${P()}_principal.empresas WHERE FILIAL = :filial`;
	try {
		return await consultar(sqlCompleta, repl);
	} catch (erro) {
		// Bases antigas podem não ter alguma coluna opcional (ex.: LOGONFE, SITE, FAX): relê só com as colunas existentes
		try {
			const presentes = new Set(await colunasExistentes('empresas', COLUNAS_EMPRESA.map(([c]) => c)));
			const campos = COLUNAS_EMPRESA.filter(([c]) => presentes.has(c)).map(([, expr]) => expr);
			if (!campos.length) {
				console.error('Modelos de documentos: dados da empresa', erro.message);
				return [];
			}
			return await consultar(`SELECT FILIAL filial, ${campos.join(', ')} FROM ${P()}_principal.empresas WHERE FILIAL = :filial`, repl);
		} catch (erroFallback) {
			console.error('Modelos de documentos: dados da empresa', erroFallback.message);
			return [];
		}
	}
}

async function empresa(filial) {
	const [e] = await consultarEmpresa(filial);
	if (!e) return {};
	const imagem = [e.LOGOMARCA, e.LOGONFE].map((b) => (b ? Buffer.from(b) : null)).find((b) => b && mimeImagem(b));
	return {
		codigo: e.filial, razao_social: t(e.razao_social), nome_fantasia: t(e.nome_fantasia) || t(e.nome_reduz), cnpj: t(e.cnpj), inscricao_estadual: t(e.inscricao),
		endereco: juntar([juntar([e.endereco, e.numero]), e.complemento], ' - '), bairro: t(e.bairro), cidade: t(e.cidade), uf: t(e.uf),
		cidade_uf: juntar([e.cidade, e.uf], '/'), cep: t(e.cep), telefone: telefoneValido(e.telefone), fax: telefoneValido(e.fax), email: t(e.email), site: t(e.site),
		logo: imagem ? `data:${mimeImagem(imagem)};base64,${imagem.toString('base64')}` : '',
	};
}

/** Empresa usada na prévia quando o modelo é para "Todas as empresas" (filial 0): prioriza a do login/liberada com logo. */
async function filialParaPrevia(req) {
	const permitidas = await filiais.permitidas(req);
	if (Array.isArray(permitidas) && !permitidas.length) return 0;
	const filtro = Array.isArray(permitidas) ? ' AND FILIAL IN (:filiais)' : '';
	const repl = Array.isArray(permitidas) ? { filiais: permitidas } : {};
	const sqlBase = (cond) => `SELECT FILIAL filial, TRIM(CNPJ) cnpj, (LOGOMARCA IS NOT NULL AND LENGTH(LOGOMARCA) > 0) tem_logo
		FROM ${P()}_principal.empresas WHERE ${cond}${filtro} ORDER BY FILIAL`;
	const lista = await consultar(sqlBase("COALESCE(SITUACAO, 'A') <> 'I'"), repl)
		.catch(() => consultar(sqlBase('1 = 1'), repl).catch(() => []));
	if (!lista.length) return 0;
	let cnpjLogin = '';
	try { cnpjLogin = limparDocumento(bancoEmpresa.atual().cnpj); } catch (e) { cnpjLogin = ''; }
	const doLogin = cnpjLogin && lista.find((e) => limparDocumento(e.cnpj) === cnpjLogin);
	if (doLogin && Number(doLogin.tem_logo)) return n(doLogin.filial);
	const comLogo = lista.find((e) => Number(e.tem_logo));
	return n((comLogo || doLogin || lista[0]).filial);
}

async function usuario(req) {
	const [u] = await consultar(`SELECT TRIM(NOME) nome, TRIM(APELIDO) apelido, TRIM(EMAIL) email FROM ${P()}_publico.cad_vend WHERE CODIGO = :u`, { u: n(req.userId) }).catch(() => []);
	return { nome: t(u && (u.nome || u.apelido)), apelido: t(u && u.apelido), email: t(u && u.email) };
}

function totais(itens, servicos, parcelas, v) {
	const produtosBruto = arred(itens.reduce((s, i) => s + i.total_bruto, 0)) || n(v.total_produtos);
	const descProdutos = n(v.desconto_produtos) || arred(itens.reduce((s, i) => s + i.desconto, 0));
	const servicosBruto = arred(servicos.reduce((s, i) => s + i.total_bruto, 0)) || n(v.total_servicos);
	const descServicos = n(v.desconto_servicos) || arred(servicos.reduce((s, i) => s + i.desconto, 0));
	const descontos = arred(descProdutos + descServicos);
	const geralBruto = arred(produtosBruto + servicosBruto + n(v.frete) + n(v.seguro) + n(v.outras_despesas) + n(v.ipi) + n(v.icms_st));
	return {
		produtos_bruto: produtosBruto, desconto_produtos: descProdutos, produtos: arred(produtosBruto - descProdutos),
		servicos_bruto: servicosBruto, desconto_servicos: descServicos, servicos: arred(servicosBruto - descServicos),
		descontos, percentual_descontos: produtosBruto + servicosBruto ? arred((descontos / (produtosBruto + servicosBruto)) * 100) : 0,
		frete: n(v.frete), seguro: n(v.seguro), outras_despesas: n(v.outras_despesas), ipi: n(v.ipi), icms_st: n(v.icms_st), iss: n(v.iss),
		geral_bruto: geralBruto, geral: n(v.total_geral) || arred(geralBruto - descontos),
		parcelas: arred(parcelas.reduce((s, p) => s + p.valor, 0)),
		quantidade_itens: itens.length, quantidade_produtos: itens.reduce((s, i) => s + i.quantidade, 0), quantidade_servicos: servicos.length,
		quantidade_parcelas: parcelas.length,
	};
}

/** Lista de itens/serviços no formato do catálogo. */
function linhas(lista, extras = new Map(), porSequencia = new Map()) {
	return (lista || []).map((i, k) => {
		const quantidade = n(i.quantidade);
		const bruto = arred(quantidade * n(i.unitario));
		const desconto = n(i.desconto);
		const x = extras.get(Number(i.produto_codigo)) || {};
		const s = porSequencia.get(Number(i.sequencia)) || {};
		const total = n(i.total) || arred(bruto - desconto);
		const linha = {
			sequencia: n(i.sequencia) || k + 1, codigo: t(i.produto_codigo ?? i.servico_codigo), descricao: t(i.descricao), complemento: t(i.complemento),
			referencia: t(x.referencia), marca: t(x.marca), ncm: t(x.ncm), unidade: t(i.unidade), quantidade, unitario: n(i.unitario), desconto,
			percentual_desconto: bruto ? arred((desconto / bruto) * 100) : 0, unitario_liquido: quantidade ? Math.round(((bruto - desconto) / quantidade) * 10000) / 10000 : n(i.unitario),
			total_bruto: bruto, total,
		};
		if (i.produto_codigo !== undefined) {
			const ipi = n(s.ipi);
			const st = n(s.icms_st);
			Object.assign(linha, {
				codigo_barras: t(x.codigo_barras), identificacao_1: t(x.identificacao_1), identificacao_2: t(x.identificacao_2),
				ipi, percentual_ipi: t(s.percentual_ipi), icms_st: st, icms_st_unitario: n(s.icms_st_unitario),
				total_tributos: arred(total + ipi + st), unitario_tributos: quantidade ? Math.round(((total + ipi + st) / quantidade) * 10000) / 10000 : 0,
				aprovado: t(s.aprovado), estoque: s.estoque === undefined || s.estoque === null ? '' : n(s.estoque),
			});
		} else Object.assign(linha, { grupo: t(s.grupo), aprovado: t(s.aprovado) });
		return linha;
	});
}

/** Linhas de grad_orca (produtos com grade, »»[GRAD] do desktop: »M1–»O7). */
function linhasGrade(lista) {
	return (lista || []).map((g, k) => {
		const quantidade = n(g.quantidade);
		const bruto = arred(quantidade * n(g.unitario));
		const desconto = n(g.desconto);
		return {
			sequencia: n(g.sequencia) || k + 1, codigo: t(g.codigo), referencia: t(g.referencia), descricao: t(g.descricao), descricao_reduzida: t(g.descricao_reduzida),
			aplicacao: t(g.aplicacao), marca: t(g.marca), ncm: t(g.ncm), unidade: t(g.unidade), quantidade, unitario: n(g.unitario),
			desconto_unitario: quantidade ? arred(desconto / quantidade) : 0, unitario_liquido: quantidade ? Math.round(((bruto - desconto) / quantidade) * 10000) / 10000 : n(g.unitario),
			total_bruto: bruto, desconto, percentual_desconto: bruto ? arred((desconto / bruto) * 100) : 0, total: arred(bruto - desconto),
		};
	});
}

const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !/^0000/.test(String(v)) && String(v) > '1900-01-01' ? String(v) : '');
const linhasContato = (lista) => (lista || []).map((c) => ({
	nome: t(c.NOME), data_nascimento: dataValida(c.data_nasc), telefone: telefoneValido(c.TELEFONE), ramal: t(c.RAMAL), fax: telefoneValido(c.FAX),
	celular: telefoneValido(c.CELULAR), email: t(c.EMAIL), setor: t(c.SETOR), observacoes: t(c.OBSERVACOES), endereco: t(c.ENDERECO), numero: t(c.NUMERO),
	complemento: t(c.COMPLEMENTO), bairro: t(c.BAIRRO), cep: t(c.CEP), cidade: t(c.CIDADE), uf: t(c.ESTADO), pais: t(c.PAIS), email_endereco: t(c.EMAIL_ENDERECO),
	cno: t(c.CNO), cni: t(c.CNI),
}));
const linhasSocio = (lista) => (lista || []).map((s) => ({ nome: t(s.nome), cpf: t(s.cpf), data_nascimento: dataValida(s.data_nasc), quota: n(s.quota) }));

/** Transportadora do documento (»F8, »FF1–»FF9); sem ela, o desktop imprime "O MESMO". */
function transportadora(tr) {
	if (!tr || !t(tr.nome)) return { nome: 'O MESMO', endereco: '', numero: '', complemento: '', bairro: '', cidade: '', uf: '', cep: '', telefone: '', celular: '' };
	return {
		nome: t(tr.nome), endereco: t(tr.endereco), numero: t(tr.numero), complemento: t(tr.complemento), bairro: t(tr.bairro), cidade: t(tr.cidade),
		uf: t(tr.uf), cep: t(tr.cep), telefone: telefoneValido(tr.telefone), celular: telefoneValido(tr.celular),
	};
}

/**
 * Monta o objeto do documento a partir da leitura da venda (v = corpo do GET /pedidos_venda/:id) e dos complementos.
 * Separado do acesso ao banco para os testes.
 */
function montarDados(v, {
	empresa: emp = {}, cliente: cli = {}, extrasProdutos = new Map(), extrasItens = new Map(), extrasServicos = new Map(), complemento = {}, usuario: usu = {}, agora = hoje(),
	extras = {}, previsao = null, viagens = [],
} = {}) {
	const itens = linhas(v.itens, extrasProdutos, extrasItens);
	const servicos = linhas(v.servicos, new Map(), extrasServicos);
	const emissao = v.data_pedido || v.data_cadastro || '';
	const parcelas = (v.parcelas || []).map((p) => ({
		numero: n(p.parcela), vencimento: p.vencimento || '', valor: n(p.valor), tipo_recebimento: t(p.tipo_recebimento),
		dias: p.vencimento && emissao ? diasEntre(emissao, p.vencimento) : '',
	}));
	const c = v.contrato || null;
	// Devolução (TIPO 5): a tela de vendas a trata como orçamento/pedido; no documento sai "Devolução de venda"
	const tipoNome = String(v.tipo) === '5' ? 'Devolução de venda' : (v.entidade || v.tipo_nome || '');
	const dados = {
		empresa: emp,
		cliente: {
			codigo: t(v.cliente_codigo), nome: t(v.cliente_nome), apelido: t(v.cliente_apelido), documento: t(v.cliente_documento), rg_ie: t(cli.rg),
			data_nascimento: cli.data_nascimento || '',
			endereco: juntar([juntar([cli.endereco, cli.numero]), cli.complemento], ' - '), logradouro: t(cli.endereco), numero: t(cli.numero), complemento: t(cli.complemento),
			bairro: t(cli.bairro), cidade: t(v.cliente_cidade), uf: t(v.cliente_uf), cidade_uf: juntar([v.cliente_cidade, v.cliente_uf], '/'), cep: t(cli.cep),
			telefone: telefoneValido(v.cliente_telefone), telefone_residencial: telefoneValido(cli.telefone_res), celular: telefoneValido(v.cliente_celular),
			email: t(v.cliente_email), pai: t(cli.pai), mae: t(cli.mae),
		},
		entrega: {
			endereco: juntar([juntar([v.entrega_endereco, v.entrega_numero]), v.entrega_complemento], ' - '), bairro: t(v.entrega_bairro), cidade: t(v.entrega_cidade),
			uf: t(v.entrega_uf), cep: t(v.entrega_cep), informacoes: t(complemento.info_entrega),
		},
		documento: {
			numero: t(v.codigo), tipo: tipoNome, situacao: t(v.situacao_nome), status: t(v.status_nome), data_cadastro: v.data_cadastro || '', hora_cadastro: t(v.hora_cadastro),
			data_emissao: emissao, data_aprovacao: v.data_aprovacao || '', validade: v.data_validade || '', previsao_entrega: v.previsao_entrega || '',
			contato: t(v.contato), forma_pagamento: t(v.forma_pagamento), tipo_pedido: t(v.tipo_pedido_nome), id_interna: t(v.id_interna), setor: t(complemento.setor),
			setor_codigo: n(complemento.setor_codigo) ? String(n(complemento.setor_codigo)) : '',
			tipo_frete: FRETES[t(v.tipo_frete)] || '', observacoes: t(v.observacoes), observacoes_2: t(complemento.observacoes2), origem: n(complemento.origem) ? String(n(complemento.origem)) : '',
			data_hoje: agora.data, hora_hoje: agora.hora,
		},
		vendedor: {
			codigo: t(v.vendedor_codigo), nome: t(v.vendedor_nome), apelido: t(complemento.vendedor_apelido), telefone: telefoneValido(complemento.vendedor_telefone),
			celular: telefoneValido(complemento.vendedor_celular), email: t(complemento.vendedor_email),
		},
		usuario: { ...usu },
		transportadora: transportadora(complemento.transportadora),
		itens, servicos, parcelas,
		grades: linhasGrade(complemento.grades),
		contatos: linhasContato(complemento.contatos),
		socios: linhasSocio(complemento.socios),
		totais: totais(itens, servicos, parcelas, v),
		assinaturas: { local_data: juntar([emp.cidade, extensoHoje(agora.data)]) },
	};
	// Previsão de viagem (chamado 51693): grupo e lista das viagens; sem previsão, vazios
	dados.previsao = previsao || { km: '', modalidade: '', modalidade_codigo: '', com_cte: '', total_viagens: '', valor_total: '', impressao: '', impressao_codigo: '', frete_no_produto: '', frete_separado: '', observacoes: '' };
	dados.viagens = viagens || [];
	if (String(v.tipo) === '3') {
		const os = complemento.os || {};
		const eq = complemento.equipamento || {};
		const hora = (h) => (/^\d{2}:\d{2}/.test(String(h || '')) && !/^00:00(:00)?$/.test(String(h)) ? String(h).slice(0, 5) : '');
		dados.os = {
			tipo_codigo: n(v.tipo_os_codigo) ? String(n(v.tipo_os_codigo)) : '', tipo: t(v.tipo_os_nome),
			local: { E: 'Externa', I: 'Interna' }[t(v.os_local).toUpperCase()] || t(v.os_local),
			data_aprovacao: v.data_aprovacao || '', hora_aprovacao: hora(os.hora_aprovacao),
			data_inicio: v.data_inicio || '', hora_inicio: hora(os.hora_inicio), data_termino: v.data_termino || '', hora_termino: hora(os.hora_termino),
			tecnico_orcamento: t(v.tecnico_orcamento_nome), tecnico_execucao_codigo: n(v.tecnico_execucao_codigo) ? String(n(v.tecnico_execucao_codigo)) : '',
			tecnico_execucao: t(v.tecnico_execucao_nome), tecnico_execucao_apelido: t(os.tecnico_apelido),
			defeito: t(v.observacoes), solucao: t(complemento.observacoes2),
			data_garantia: os.data_garantia || '', dias_garantia: n(os.dias_garantia) || '', nf_entrada: t(os.nf_entrada),
			pedido_compra: n(os.pedido_compra) ? String(os.pedido_compra).trim() : t(os.pedido_compra).replace(/^0$/, ''),
			lote: t(os.lote),
		};
		dados.equipamento = {
			codigo: n(eq.codigo) ? String(n(eq.codigo)) : '', descricao: t(eq.descricao), marca: t(eq.marca), modelo: t(eq.modelo), serie: t(eq.serie),
			patrimonio: t(eq.patrimonio) || t(os.patrimonio), voltagem: t(eq.voltagem), cor: t(eq.cor), acessorio: t(eq.acessorio),
			observacao_cliente: t(eq.observacao_cliente), observacao_oficina: t(eq.observacao_oficina), defeito: t(eq.defeito),
		};
		dados.checklists = (complemento.checklists || []).map((k) => ({
			codigo: String(n(k.codigo)), descricao: t(k.descricao), itens: t(k.itens),
			// Itens marcados, um por linha (»»[ITEN] do desktop: »S5 e »S6)
			itens_lista: (k.itens_lista || []).map((i) => ({ codigo: String(n(i.codigo)), descricao: t(i.descricao) })),
		}));
	}
	if (c) {
		dados.contrato = {
			inicio_vigencia: c.inicio_vigencia || '', fim_vigencia: c.fim_vigencia || '',
			meses_vigencia: mesesEntre(c.inicio_vigencia, c.fim_vigencia), dias_vigencia: c.inicio_vigencia && c.fim_vigencia ? diasEntre(c.inicio_vigencia, c.fim_vigencia) + 1 : '',
			periodicidade: t(c.periodicidade_nome) || t(complemento.periodicidade_nome), dia_vencimento: c.dia_vencimento || '',
			valor_parcela: parcelas.length ? parcelas[0].valor : '', desconto_vencimento: n(c.desconto_vencimento) || '', data_fechamento: c.data_fechamento || '',
			cliente_financeiro: t(c.cliente_financeiro_nome), responsavel_financeiro: t(c.responsavel_nome),
			representante_nome: t(c.represent_legal), representante_cpf: t(c.cpf_repres), representante_rg: t(c.rg_repres),
			testemunha1_nome: t(c.testemunha_1), testemunha1_cpf: t(c.cpf_test_1), testemunha1_rg: t(c.rg_test_1),
			testemunha2_nome: t(c.testemunha_2), testemunha2_cpf: t(c.cpf_test_2), testemunha2_rg: t(c.rg_test_2),
		};
	}
	return extrasVenda.montar(dados, extras, v, { tipoWeb: tipoDoRegistro(v) || '', hoje: agora.data });
}

/** Dados do registro de venda para o documento (com as permissões e a visibilidade da tela de vendas). */
async function carregar(req, codigo, { extras: comExtras = true, frete: modoFrete = '' } = {}) {
	const real = Number(helper.verificarDecodificarPk(codigo)) || 0;
	if (!real) throw new ErroProvedor(404, 'Registro de venda não encontrado.');
	const { status, corpo } = await lerVenda(req, real);
	if (status !== 200 || !corpo || !corpo.codigo) throw new ErroProvedor(status === 200 ? 404 : status, (corpo && corpo.message) || 'Registro de venda não encontrado.');
	// Previsão de viagem: frete junto com o produto (CIF) ou separado (FOB), conforme a escolha na impressão
	const ajuste = freteVenda.ajustar(corpo, modoFrete);
	const v = ajuste.v;
	const codigosProdutos = [...new Set((v.itens || []).map((i) => Number(i.produto_codigo)).filter(Boolean))];
	const [emp, [cli = {}], produtos, [comp = {}], usu] = await Promise.all([
		empresa(v.filial),
		consultar(`SELECT TRIM(RG) rg, IF(DATA_NASC > '1900-01-01', DATE_FORMAT(DATA_NASC, '%Y-%m-%d'), '') data_nascimento, TRIM(ENDERECO) endereco, TRIM(NUMERO) numero,
			TRIM(COMPLEMENTO) complemento, TRIM(BAIRRO) bairro, TRIM(CEP) cep, TRIM(TELEFONE_RES) telefone_res, TRIM(PAI) pai, TRIM(MAE) mae
			FROM ${P()}_publico.cad_clie WHERE CODIGO = :c`, { c: n(v.cliente_codigo) }).catch(() => [{}]),
		codigosProdutos.length ? consultar(`SELECT p.CODIGO codigo, TRIM(p.REFERENCIA) referencia, TRIM(p.CLASS_FISCAL) ncm, TRIM(m.DESCRICAO) marca,
			TRIM(p.NUM_FABRICANTE) codigo_barras, TRIM(p.NUM_ORIGINAL) identificacao_1, TRIM(p.OUTRO_COD) identificacao_2
			FROM ${P()}_publico.cad_prod p LEFT JOIN ${P()}_publico.cad_pmar m ON m.CODIGO = p.MARCA AND p.MARCA > 0 WHERE p.CODIGO IN (:lista)`, { lista: codigosProdutos })
			.catch(() => consultar(`SELECT CODIGO codigo, TRIM(REFERENCIA) referencia, TRIM(CLASS_FISCAL) ncm FROM ${P()}_publico.cad_prod WHERE CODIGO IN (:lista)`, { lista: codigosProdutos }).catch(() => []))
			: [],
		consultar(`SELECT CONVERT(c.OBSERVACOES2 USING utf8) observacoes2, TRIM(c.INFO_ENTREGA) info_entrega, TRIM(s.NOME) setor, c.ORCAMENTO_ORIGEM_ID origem,
			c.SETOR setor_codigo, c.TRANSPORTADORA transportadora_codigo,
			TRIM(v.APELIDO) vendedor_apelido, TRIM(v.TELEFONE) vendedor_telefone, TRIM(v.CELULAR) vendedor_celular, TRIM(v.EMAIL) vendedor_email
			FROM ${P()}_principal.cad_orca c LEFT JOIN ${P()}_principal.setores s ON s.CODIGO = c.SETOR AND c.SETOR > 0
			LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = c.VENDEDOR WHERE c.CODIGO = :c`, { c: real }).catch(() => [{}]),
		usuario(req),
	]);
	// Ordem de serviço: horas, garantia, nota de entrada, pedido do cliente, técnico, produto do cliente (prod_clie) e
	// check-lists (check_os), como a impressão do desktop (uFuncoesImpressaoOrcamento: »R0–»R9, »S0–»S4, »T1–»T16, »Q9)
	if (String(v.tipo) === '3') Object.assign(comp, await complementoOs(real, v));
	const [extrasItens, extrasServicos, partes, extras] = await Promise.all([
		tributosDosItens(real, v).catch((e) => { console.error('Modelos de documentos: tributos dos itens', e.message); return new Map(); }),
		servicosExtras(real).catch(() => new Map()),
		partesDoDocumento(v, comp).catch(() => ({})),
		!comExtras ? {} : extrasVenda.carregar(real, v, { usuario: req.userId }).catch((e) => { console.error('Modelos de documentos: variáveis do desktop', e.message); return {}; }),
	]);
	Object.assign(comp, partes);
	let periodicidadeNome = '';
	if (v.contrato && v.contrato.periodicidade) {
		try { periodicidadeNome = (require('../../vendas/contrato_parcelas').NOMES_PERIODO || {})[v.contrato.periodicidade] || ''; } catch (e) { periodicidadeNome = ''; }
	}
	const extrasProdutos = new Map(produtos.map((p) => [Number(p.codigo), p]));
	const dados = montarDados(v, {
		empresa: emp, cliente: cli, extrasProdutos, extrasItens, extrasServicos, complemento: { ...comp, periodicidade_nome: periodicidadeNome }, usuario: usu, extras,
		previsao: ajuste.previsao, viagens: ajuste.viagens,
	});
	return {
		registro: {
			codigo: v.codigo, tipo: v.tipo, filial: Number(v.filial), situacao: v.situacao, entidade: v.entidade, data_pedido: v.data_pedido,
			previsao_viagem: v.previsao_viagem ? { modalidade: v.previsao_viagem.modalidade } : null,
		},
		dados,
		completar: (texto) => extrasVenda.tardios(dados, extras.contexto || {}, texto),
	};
}

/**
 * Por sequência do produto: IPI e ICMS-ST (tributos_item.js, como a impressão do desktop), a situação (»D4) e o estoque
 * no setor do documento (»Ê7, prod_setor do cad_orca.SETOR).
 */
async function tributosDosItens(codigo, v) {
	const itens = await consultar(`SELECT o.SEQUENCIA, o.QUANTIDADE, o.UNITARIO, o.DESCONTO, o.FATOR_QTDE, o.APROVADO, o.CST, o.REGRA_ICMS,
		o.TIPO_TRIBUT_IPI, o.ALIQ_VAL_IPI, o.FRETE_IPI, o.SUBTRAI_DESCONTO_BASE_IPI, o.FRETE, o.SEGURO, o.OUTRAS_DESP,
		o.ALIQ_SUBST, o.INCID_SUBST, o.MARG_SUBST, o.PAUTA_SUBST, o.APLIC_MVA, o.INCID_SUBTR, o.ALIQ_SUBTR,
		TRIM(rg.CTM) ctm, ps.ESTOQUE estoque
		FROM ${P()}_principal.pro_orca o
		JOIN ${P()}_principal.cad_orca c ON c.CODIGO = o.ORCAMENTO
		LEFT JOIN ${P()}_publico.regras_icms rg ON rg.CODIGO = o.REGRA_ICMS AND o.REGRA_ICMS > 0
		LEFT JOIN ${P()}_principal.prod_setor ps ON ps.PRODUTO = o.PRODUTO AND ps.SETOR = c.SETOR AND c.SETOR > 0
		WHERE o.ORCAMENTO = :c`, { c: codigo });
	if (!itens.length) return new Map();
	const [[emp = {}], [orca = {}]] = await Promise.all([
		consultar(`SELECT TRIM(TIPO_DESC_TRIBUT) tipo_desc, TRIM(REGIME_TRIBUT) regime FROM ${P()}_principal.empresas WHERE FILIAL = :f`, { f: n(v.filial) }).catch(() => [{}]),
		consultar(`SELECT CONSUMIDOR_FINAL consumidor FROM ${P()}_principal.cad_orca WHERE CODIGO = :c`, { c: codigo }).catch(() => [{}]),
	]);
	// CTM: percentual da regra de atividade da 1ª atividade do cliente para a regra do item (desktop: cli_ativ + regras_ativ)
	const regrasCtm = [...new Set(itens.filter((i) => t(i.ctm).toUpperCase() === 'C').map((i) => n(i.REGRA_ICMS)))];
	const ctmCliente = new Map(regrasCtm.length ? (await consultar(`SELECT ra.REGRA regra, ra.CTM ctm FROM ${P()}_publico.cli_ativ at
		JOIN ${P()}_publico.regras_ativ ra ON ra.CNAE = at.ATIVIDADE WHERE at.SEQUENCIA = 1 AND at.CLIENTE = :cli AND ra.REGRA IN (:regras)`,
	{ cli: n(v.cliente_codigo), regras: regrasCtm }).catch(() => [])).map((r) => [n(r.regra), n(r.ctm)]) : []);
	const opcoes = { descontoAntesDoTributo: t(emp.tipo_desc).toUpperCase() === 'I', regimeNormal: t(emp.regime).toUpperCase() !== 'N', consumidorFinal: t(orca.consumidor).toUpperCase() === 'S' };
	return new Map(itens.map((i) => [n(i.SEQUENCIA), {
		...tributosItem(i, { ...opcoes, ctm: i.ctm, ctmCliente: ctmCliente.get(n(i.REGRA_ICMS)) }),
		aprovado: aprovado(APROVADO_PRODUTO, i.APROVADO), estoque: i.estoque,
	}]));
}

/** Por sequência do serviço: grupo (»D8, cad_sgru) e situação (»E4). */
async function servicosExtras(codigo) {
	const linhasServico = await consultar(`SELECT s.SEQUENCIA sequencia, s.APROVADO aprovado, TRIM(g.NOME) grupo
		FROM ${P()}_principal.ser_orca s LEFT JOIN ${P()}_publico.cad_serv cs ON cs.CODIGO = s.SERVICO
		LEFT JOIN ${P()}_publico.cad_sgru g ON g.CODIGO = cs.GRUPO AND cs.GRUPO > 0 WHERE s.ORCAMENTO = :c`, { c: codigo });
	return new Map(linhasServico.map((s) => [n(s.sequencia), { grupo: t(s.grupo), aprovado: aprovado(APROVADO_SERVICO, s.aprovado) }]));
}

/** Transportadora (cad_forn), grades (grad_orca), contatos ativos (cli_cont) e sócios (cli_socios) do cliente. */
async function partesDoDocumento(v, comp) {
	const vazio = () => [];
	const [[tr], grades, contatos, socios] = await Promise.all([
		n(comp.transportadora_codigo) ? consultar(`SELECT TRIM(RAZAO_SOCIAL) nome, TRIM(ENDERECO) endereco, TRIM(NUMERO) numero, TRIM(COMPLEMENTO) complemento,
			TRIM(BAIRRO) bairro, TRIM(CIDADE) cidade, TRIM(ESTADO) uf, TRIM(CEP) cep, TRIM(TELEFONE) telefone, TRIM(CELULAR) celular
			FROM ${P()}_publico.cad_forn WHERE CODIGO = :c`, { c: n(comp.transportadora_codigo) }).catch(() => [null]) : [null],
		consultar(`SELECT o.SEQUENCIA sequencia, o.GRADE codigo, TRIM(g.NUM_ORIGINAL) referencia, TRIM(g.DESCRICAO) descricao, TRIM(g.DESCR_REDUZ) descricao_reduzida,
			TRIM(g.APLICACAO) aplicacao, TRIM(m.DESCRICAO) marca, TRIM(cf.NCM) ncm, TRIM(o.UNIDADE) unidade, o.QUANTIDADE quantidade, o.UNITARIO unitario, o.DESCONTO desconto
			FROM ${P()}_principal.grad_orca o LEFT JOIN ${P()}_publico.grades g ON g.CODIGO = o.GRADE
			LEFT JOIN ${P()}_publico.cad_pmar m ON m.CODIGO = g.MARCA AND g.MARCA > 0
			LEFT JOIN ${P()}_publico.class_fiscal cf ON cf.CODIGO = g.CLASS_FISCAL
			WHERE o.ORCAMENTO = :c ORDER BY o.SEQUENCIA`, { c: n(v.codigo) }).catch(vazio),
		consultar(`SELECT *, IF(DATA_NASC > '1900-01-01', DATE_FORMAT(DATA_NASC, '%Y-%m-%d'), '') data_nasc FROM ${P()}_publico.cli_cont
			WHERE CLIENTE = :c AND COALESCE(ATIVO, 'S') <> 'N' AND TRIM(NOME) <> '' ORDER BY SEQUENCIA, CODIGO`, { c: n(v.cliente_codigo) }).catch(vazio),
		consultar(`SELECT TRIM(SOCIO) nome, TRIM(CPF) cpf, IF(DATA_NASC > '1900-01-01', DATE_FORMAT(DATA_NASC, '%Y-%m-%d'), '') data_nasc, QUOTA quota
			FROM ${P()}_publico.cli_socios WHERE CLIENTE = :c ORDER BY SEQUENCIA`, { c: n(v.cliente_codigo) }).catch(vazio),
	]);
	return { transportadora: tr || null, grades, contatos, socios };
}

async function complementoOs(codigo, v) {
	const [os = {}] = await consultar(`SELECT c.HORA_APROV hora_aprovacao, c.HORA_INICIO hora_inicio, c.HORA_TERMINO hora_termino,
		IF(c.DATA_GARANTIA > '1900-01-01', DATE_FORMAT(c.DATA_GARANTIA, '%Y-%m-%d'), '') data_garantia, c.DIAS_GARANTIA dias_garantia,
		TRIM(c.NF_ENT_OS) nf_entrada, TRIM(c.pedido_os) pedido_compra, TRIM(c.PATR_PROD_OS) patrimonio, c.COD_PROD_OS cod_prod, c.CLIENTE cliente,
		TRIM(t.APELIDO) tecnico_apelido, IF(c.COD_PROD_OS_LOCACAO <> 0, TRIM(ls.LOTE), '') lote
		FROM ${P()}_principal.cad_orca c LEFT JOIN ${P()}_publico.cad_vend t ON t.CODIGO = c.TECNICO_EXECUCAO_OS_ID AND c.TECNICO_EXECUCAO_OS_ID > 0
		LEFT JOIN ${P()}_publico.lotes_series ls ON ls.CODIGO = c.COD_LOTE_SERIE_OS_LOCACAO AND c.COD_LOTE_SERIE_OS_LOCACAO > 0
		WHERE c.CODIGO = :c`, { c: codigo }).catch(() => [{}]);
	const [equipamento = {}] = n(os.cod_prod) ? await consultar(`SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, TRIM(p.SERIE) serie, TRIM(p.PATRIMONIO) patrimonio,
		TRIM(p.MODELO) modelo, TRIM(p.VOLTAGEM) voltagem, TRIM(p.COR) cor, TRIM(p.ACESSORIO) acessorio, TRIM(p.OBSERVACAO_CLIENTE) observacao_cliente,
		TRIM(p.OBSERVACAO_OFICINA) observacao_oficina, CONVERT(p.DEFEITO USING utf8) defeito, TRIM(m.DESCRICAO) marca
		FROM ${P()}_publico.prod_clie p LEFT JOIN ${P()}_publico.cad_pmar m ON m.CODIGO = p.MARCA_ID AND p.MARCA_ID > 0
		WHERE p.CLIENTE = :cliente AND p.CODIGO = :cod`, { cliente: n(os.cliente || v.cliente_codigo), cod: n(os.cod_prod) }).catch(() => [{}]) : [{}];
	const checklists = await consultar(`SELECT co.CHECKLIST codigo, TRIM(cl.DESCRICAO) descricao,
		GROUP_CONCAT(TRIM(ic.DESCRICAO) ORDER BY ic.DESCRICAO SEPARATOR ', ') itens
		FROM ${P()}_principal.check_os co LEFT JOIN ${P()}_publico.checklists cl ON cl.CODIGO = co.CHECKLIST
		LEFT JOIN ${P()}_publico.itens_check ic ON ic.CHECKLIST = co.CHECKLIST AND ic.CODIGO = co.ITEM_CHECK
		WHERE co.OS = :c GROUP BY co.CHECKLIST, cl.DESCRICAO ORDER BY co.CHECKLIST`, { c: codigo }).catch(() => []);
	// Itens marcados de cada check-list, um por linha (»»[ITEN]: em ordem de descrição, como o desktop)
	const itensCheck = checklists.length ? await consultar(`SELECT co.CHECKLIST checklist, co.ITEM_CHECK codigo, TRIM(ic.DESCRICAO) descricao
		FROM ${P()}_principal.check_os co LEFT JOIN ${P()}_publico.itens_check ic ON ic.CHECKLIST = co.CHECKLIST AND ic.CODIGO = co.ITEM_CHECK
		WHERE co.OS = :c ORDER BY co.CHECKLIST, ic.DESCRICAO`, { c: codigo }).catch(() => []) : [];
	for (const k of checklists) k.itens_lista = itensCheck.filter((i) => n(i.checklist) === n(k.codigo));
	return { os, equipamento, checklists };
}

/** Dados de exemplo para a prévia sem registro (a empresa é a do modelo, quando houver). */
async function ficticio(tipo, req, filial) {
	const agora = hoje();
	const dia = (d) => new Date(Date.now() + d * 86400000).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
	let emp = {
		razao_social: 'Empresa Exemplo Ltda', nome_fantasia: 'Exemplo', cnpj: '11222333000181', inscricao_estadual: '9012345678', endereco: 'Rua das Flores, 100 - Sala 2',
		bairro: 'Centro', cidade: 'Maringá', uf: 'PR', cidade_uf: 'Maringá/PR', cep: '87010000', telefone: '4430000000', fax: '', email: 'contato@exemplo.com.br', site: 'www.exemplo.com.br', logo: '',
	};
	if (req) {
		const filialCodigo = n(helper.verificarDecodificarPk(filial)) || (await filialParaPrevia(req));
		if (filialCodigo) {
			const real = await empresa(filialCodigo).catch(() => ({}));
			if (real.razao_social) emp = real;
			else if (real.logo) emp = { ...emp, logo: real.logo };
		}
	}
	const v = {
		codigo: 1234, tipo: { contrato_venda: 4, ordem_servico: 3, devolucao_venda: 5 }[tipo] || 1,
		entidade: { orcamento_venda: 'Orçamento de venda', pedido_venda: 'Pedido de venda', contrato_venda: 'Contrato', ordem_servico: 'Ordem de serviço', devolucao_venda: 'Devolução' }[tipo] || 'Orçamento de venda',
		situacao_nome: tipo === 'pedido_venda' ? 'Aprovado' : 'Em aberto', status_nome: 'Aguardando cliente', data_cadastro: dia(-3), hora_cadastro: '09:15:00',
		data_pedido: tipo === 'pedido_venda' ? dia(-1) : '', data_aprovacao: tipo === 'pedido_venda' ? dia(-1) : '', data_validade: dia(12), previsao_entrega: dia(15),
		contato: 'Maria Souza', forma_pagamento: '30/60/90 dias', tipo_pedido_nome: 'Venda', id_interna: 'PV-2026-0042', tipo_frete: '0',
		observacoes: 'Entrega em horário comercial.\nConferir as medidas antes da instalação.',
		cliente_codigo: 501, cliente_nome: 'Cliente Exemplo Ltda', cliente_apelido: 'Cliente Exemplo', cliente_documento: '12345678000195', cliente_cidade: 'Londrina', cliente_uf: 'PR',
		cliente_telefone: '4333334444', cliente_celular: '43999998888', cliente_email: 'compras@cliente-exemplo.com.br',
		entrega_endereco: 'Avenida dos Exemplos', entrega_numero: '500', entrega_bairro: 'Jardim Modelo', entrega_cidade: 'Londrina', entrega_uf: 'PR', entrega_cep: '86000000',
		vendedor_codigo: 7, vendedor_nome: 'João Vendedor',
		itens: [
			{ sequencia: 1, produto_codigo: 1001, descricao: 'Cadeira de escritório giratória', complemento: 'cor preta', unidade: 'UN', quantidade: 4, unitario: 389.9, desconto: 40 },
			{ sequencia: 2, produto_codigo: 1002, descricao: 'Mesa de reunião 2,00 m', complemento: '', unidade: 'UN', quantidade: 1, unitario: 1450, desconto: 0 },
			{ sequencia: 3, produto_codigo: 1003, descricao: 'Cabo de rede Cat6', complemento: 'caixa', unidade: 'M', quantidade: 30.5, unitario: 3.2, desconto: 0 },
		],
		servicos: [{ sequencia: 1, servico_codigo: 20, descricao: 'Montagem e instalação', complemento: '', quantidade: 1, unitario: 250, desconto: 0 }],
		frete: 80, seguro: 0, outras_despesas: 0, ipi: 0, icms_st: 0, iss: 0,
		parcelas: [1, 2, 3].map((k) => ({ parcela: k, vencimento: dia(30 * k), valor: 0, tipo_recebimento: 'Boleto bancário' })),
	};
	const bruto = v.itens.reduce((s, i) => s + i.quantidade * i.unitario, 0) + 250 + 80;
	const total = arred(bruto - 40);
	v.total_geral = total;
	const parcela = arred(total / 3);
	v.parcelas.forEach((p, k) => { p.valor = k < 2 ? parcela : arred(total - parcela * 2); });
	if (tipo === 'contrato_venda') {
		v.contrato = {
			inicio_vigencia: dia(1), fim_vigencia: dia(365), periodicidade_nome: 'Mensal', dia_vencimento: 10, desconto_vencimento: 0, data_fechamento: '',
			represent_legal: 'Ana Representante', cpf_repres: '52998224725', rg_repres: '12.345.678-9',
			testemunha_1: 'Carlos Testemunha', cpf_test_1: '11144477735', rg_test_1: '1.234.567', testemunha_2: 'Beatriz Testemunha', cpf_test_2: '39053344705', rg_test_2: '7.654.321',
			cliente_financeiro_nome: '', responsavel_nome: '',
		};
	}
	let complementoExtra = {};
	if (tipo === 'ordem_servico') {
		Object.assign(v, {
			tipo_os_codigo: 2, tipo_os_nome: 'Manutenção corretiva', os_local: 'I', data_inicio: dia(-2), data_termino: dia(-1),
			tecnico_orcamento_nome: 'Paulo Técnico', tecnico_execucao_codigo: 12, tecnico_execucao_nome: 'Paulo Técnico',
			observacoes: 'Equipamento não liga; cliente relata cheiro de queimado.', itens: v.itens.slice(2), servicos: [{ sequencia: 1, servico_codigo: 31, descricao: 'Reparo da fonte de alimentação', complemento: '', quantidade: 1, unitario: 180, desconto: 0 }],
		});
		complementoExtra = {
			observacoes2: 'Fonte substituída e cabo de alimentação trocado. Testado por 2 horas.',
			os: { hora_aprovacao: '10:30:00', hora_inicio: '08:00:00', hora_termino: '11:45:00', data_garantia: dia(89), dias_garantia: 90, nf_entrada: '4521', pedido_compra: 'PC-778', tecnico_apelido: 'Paulo', lote: 'L-2026-118' },
			equipamento: {
				codigo: 3, descricao: 'Impressora térmica de balcão', marca: 'Marca Exemplo', modelo: 'TX-200', serie: 'SN-0099812', patrimonio: 'PAT-4410', voltagem: 'Bivolt',
				cor: 'Preta', acessorio: 'Cabo USB e fonte', observacao_cliente: 'Usada no caixa 2', observacao_oficina: 'Gabinete com risco lateral', defeito: 'Não liga',
			},
			checklists: [
				{ codigo: 1, descricao: 'Recebimento do equipamento', itens: 'Cabo de força, Fonte, Gabinete sem trincas',
					itens_lista: [{ codigo: 1, descricao: 'Cabo de força' }, { codigo: 2, descricao: 'Fonte' }, { codigo: 3, descricao: 'Gabinete sem trincas' }] },
				{ codigo: 2, descricao: 'Testes finais', itens: 'Impressão de teste, Corte do papel', itens_lista: [{ codigo: 1, descricao: 'Impressão de teste' }, { codigo: 2, descricao: 'Corte do papel' }] },
			],
		};
	}
	if (tipo === 'devolucao_venda') {
		Object.assign(v, { situacao_nome: 'Em aberto', status_nome: '', servicos: [], frete: 0, itens: v.itens.slice(0, 1).map((i) => ({ ...i, quantidade: 2, desconto: 0 })), observacoes: 'Produto com defeito de fabricação.' });
		complementoExtra = { origem: 1180 };
	}
	if (complementoExtra.os || tipo === 'devolucao_venda') {
		const bruto2 = v.itens.reduce((s2, i) => s2 + i.quantidade * i.unitario - (i.desconto || 0), 0) + v.servicos.reduce((s2, i) => s2 + i.quantidade * i.unitario, 0) + n(v.frete);
		v.total_geral = arred(bruto2);
		v.parcelas = tipo === 'devolucao_venda' ? [] : [{ parcela: 1, vencimento: dia(30), valor: v.total_geral, tipo_recebimento: 'Boleto bancário' }];
	}
	const tributos = (ipi, st, q) => ({ ipi, percentual_ipi: ipi ? '5,00%' : '', icms_st: st, icms_st_unitario: q ? arred(st / q) : 0, aprovado: 'APROVADO', estoque: 12 });
	return montarDados(v, {
		empresa: emp,
		extrasItens: new Map(v.itens.map((i) => [i.sequencia, i.sequencia === 1 ? tributos(75.98, 0, i.quantidade) : tributos(0, 0, i.quantidade)])),
		extrasServicos: new Map(v.servicos.map((sv) => [sv.sequencia, { grupo: 'Instalações', aprovado: 'APROVADO' }])),
		cliente: { rg: '9876543210', endereco: 'Rua do Cliente', numero: '45', complemento: 'Bloco B', bairro: 'Centro', cep: '86010000', telefone_res: '', pai: '', mae: '' },
		extrasProdutos: new Map([
			[1001, { referencia: 'CAD-01', marca: 'Marca Exemplo', ncm: '94013000', codigo_barras: '7890000000017', identificacao_1: 'CG-500', identificacao_2: 'A-17' }],
			[1002, { referencia: 'MES-20', marca: 'Marca Exemplo', ncm: '94033000', codigo_barras: '7890000000024', identificacao_1: 'MR-200', identificacao_2: '' }],
		]),
		complemento: {
			setor: 'Loja', setor_codigo: 1,
			transportadora: { nome: 'Transportes Exemplo Ltda', endereco: 'Rodovia do Exemplo', numero: 'km 12', complemento: '', bairro: 'Distrito Industrial', cidade: 'Maringá', uf: 'PR', cep: '87065000', telefone: '4432221111', celular: '' },
			grades: tipo === 'ordem_servico' ? [] : [{ sequencia: 1, codigo: 15, referencia: 'CAM-BAS', descricao: 'Camiseta básica', descricao_reduzida: 'Camiseta', aplicacao: '', marca: 'Marca Exemplo', ncm: '61091000', unidade: 'UN', quantidade: 12, unitario: 39.9, desconto: 0 }],
			contatos: [{ NOME: 'Maria Souza', TELEFONE: '4333334444', CELULAR: '43999997777', EMAIL: 'maria@cliente-exemplo.com.br', SETOR: 'Compras' }],
			socios: [{ nome: 'Ana Sócia Exemplo', cpf: '52998224725', data_nasc: '', quota: 60 }, { nome: 'Bruno Sócio Exemplo', cpf: '11144477735', data_nasc: '', quota: 40 }],
			observacoes2: '', info_entrega: 'Portão lateral', vendedor_apelido: 'João', vendedor_telefone: '4430001111', vendedor_celular: '44988887777', vendedor_email: 'joao@exemplo.com.br', ...complementoExtra },
		usuario: { nome: 'Usuário do Sistema', apelido: 'usuario', email: 'usuario@exemplo.com.br' },
		agora,
		extras: extrasVenda.exemplo(tipo),
	});
}

module.exports = { carregar, ficticio, montarDados, tipoDoRegistro, mesesEntre, ErroProvedor, mimeImagem, empresa };
