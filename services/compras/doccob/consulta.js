const b = require('../../financeiro/baixa/banco');
const filiais = require('../../../utils/filiais_usuario');
const leitor = require('./leitor');
const regras = require('./regras');

/*
 * Leituras da importação DOCCOB: opções do quadro "Dados do pagamento" (empresas liberadas, planos financeiros
 * analíticos, centros de custo e tipos de pagamento), os cadastros conferidos antes de gravar e a prévia do arquivo
 * (sem gravar): transportadora e empresa sugeridas pelo CNPJ, documentos já lançados, conhecimentos já lançados como
 * nota de entrada e o cliente de cada destinatário.
 */

const { ErroDoccob, inteiro } = regras;
const MAX_BYTES = 5 * 1024 * 1024;
const n = (v) => Number(v) || 0;
const txt = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const SO_DIGITOS = (col) => `REPLACE(REPLACE(REPLACE(${col}, '.', ''), '/', ''), '-', '')`;
const unicos = (lista) => [...new Set(lista.filter(Boolean))];

/* ---------- Opções ---------- */

async function empresas(req, t = null) {
	const condicao = await filiais.condicao(req, 'E.FILIAL');
	const linhas = await b.consultar(`SELECT E.FILIAL codigo, IFNULL(E.NOME_REDUZ, '') nome, IFNULL(E.CNPJ, '') cnpj FROM ${b.PRI()}.empresas E
		WHERE E.SITUACAO = 'A'${condicao} ORDER BY E.FILIAL`, {}, t);
	return linhas.map((e) => ({ codigo: n(e.codigo), nome: `${String(e.codigo).padStart(2, '0')} - ${txt(e.nome)}`, cnpj: leitor.digitos(e.cnpj) }));
}

async function planos(t = null) {
	const l = await b.consultar(`SELECT CODIGO codigo, IFNULL(NOME, '') nome FROM ${b.PRI()}.plano_financeiro
		WHERE TIPO = 'O' AND IFNULL(ATIVO, 'S') = 'S' ORDER BY NOME`, {}, t);
	return l.map((p) => ({ codigo: n(p.codigo), nome: `${p.codigo} - ${txt(p.nome)}` }));
}

async function centrosCusto(t = null) {
	const l = await b.consultar(`SELECT CODIGO codigo, IFNULL(NOME, '') nome FROM ${b.PRI()}.centro_custo
		WHERE IFNULL(ATIVO, 'S') = 'S' ORDER BY NOME`, {}, t);
	return l.map((c) => ({ codigo: n(c.codigo), nome: `${c.codigo} - ${txt(c.nome)}` }));
}

async function tiposPagamento(t = null) {
	const l = await b.consultar(`SELECT CODIGO codigo, IFNULL(NOME, '') nome FROM ${b.FIN()}.tip_rece
		WHERE IFNULL(ATIVO, 'S') = 'S' ORDER BY NOME`, {}, t);
	return l.map((x) => ({ codigo: n(x.codigo), nome: `${x.codigo} - ${txt(x.nome)}` }));
}

/** GET /doccob/opcoes: listas do quadro "Dados do pagamento" e os valores padrão (hoje e a competência do mês). */
async function opcoes(req) {
	const [lista, listaPlanos, listaCentros, listaTipos] = await Promise.all([empresas(req), planos(), centrosCusto(), tiposPagamento()]);
	const dia = regras.hoje();
	return {
		empresas: lista.map(({ codigo, nome }) => ({ codigo, nome })),
		planos: listaPlanos,
		centros_custo: listaCentros,
		tipos_pagamento: listaTipos,
		padroes: { data_lancamento: dia, competencia: regras.competencia(dia) },
	};
}

/* ---------- Cadastros conferidos ---------- */

async function fornecedor(codigo, t = null) {
	if (!inteiro(codigo)) return null;
	const [f] = await b.consultar(`SELECT CODIGO codigo, IFNULL(NOME_FANTASIA, '') fantasia, IFNULL(RAZAO_SOCIAL, '') razao, IFNULL(ATIVO, 'S') ativo
		FROM ${b.PUB()}.cad_forn WHERE CODIGO = :c`, { c: inteiro(codigo) }, t);
	return f ? { codigo: n(f.codigo), nome: txt(f.fantasia) || txt(f.razao), ativo: f.ativo !== 'N' } : null;
}

async function umDaLista(sql, codigo, t) {
	if (!inteiro(codigo)) return null;
	const [r] = await b.consultar(sql, { c: inteiro(codigo) }, t);
	return r || null;
}

/** Tudo o que o quadro "Dados do pagamento" aponta, lido do banco para conferir antes de gravar. */
async function contexto(req, dados, t = null) {
	const empresaLiberada = dados.empresa ? (await empresas(req, t)).some((e) => e.codigo === dados.empresa) : false;
	const [forn, plano, centro, tipoPagamento] = await Promise.all([
		fornecedor(dados.fornecedor, t),
		umDaLista(`SELECT CODIGO codigo FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :c AND TIPO = 'O' AND IFNULL(ATIVO, 'S') = 'S'`, dados.plano, t),
		umDaLista(`SELECT CODIGO codigo FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c AND IFNULL(ATIVO, 'S') = 'S'`, dados.centro_custo, t),
		umDaLista(`SELECT CODIGO codigo FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c AND IFNULL(ATIVO, 'S') = 'S'`, dados.tipo_pagamento, t),
	]);
	return { empresaLiberada, fornecedor: forn && forn.ativo ? forn : null, plano, centro, tipoPagamento };
}

/** Dados do pagamento enviados pela tela, conferidos e normalizados. */
function dadosDoCorpo(corpo = {}) {
	const d = corpo.dados || corpo;
	const vencimentos = {};
	if (d.vencimentos && typeof d.vencimentos === 'object') {
		for (const [numero, data] of Object.entries(d.vencimentos)) {
			const iso = regras.dataIso(data);
			if (iso) vencimentos[String(numero)] = iso;
		}
	}
	return {
		empresa: inteiro(d.empresa), fornecedor: inteiro(d.fornecedor), plano: inteiro(d.plano), centro_custo: inteiro(d.centro_custo),
		tipo_pagamento: inteiro(d.tipo_pagamento), data_lancamento: regras.dataIso(d.data_lancamento),
		competencia: regras.competenciaValida(d.competencia), vencimentos,
		confirmar_existentes: d.confirmar_existentes === true || d.confirmar_existentes === 'S' || d.confirmar_existentes === 'true',
	};
}

/* ---------- Arquivo ---------- */

function lerArquivo({ nome, buffer }) {
	if (!buffer || !buffer.length) throw new ErroDoccob(422, 'O arquivo está vazio.');
	if (buffer.length > MAX_BYTES) throw new ErroDoccob(422, 'O arquivo passa de 5 MB.');
	const lido = leitor.ler(buffer);
	if (!lido.documentos.length) {
		const motivos = lido.erros.slice(0, 10).map((e) => `Linha ${e.linha}: ${e.mensagem}`);
		throw new ErroDoccob(422, `O arquivo ${nome || ''} não tem nenhum documento de cobrança (registro 352) válido.${motivos.length ? `<br>${motivos.join('<br>')}` : ''}`, { erros: lido.erros });
	}
	return lido;
}

/** Fornecedores pelo CNPJ/CPF (só dígitos): Map documento → { codigo, nome }; ativo antes do inativo, como o desktop pegava o primeiro. */
async function fornecedoresPorDocumento(docs, t = null) {
	const lista = unicos(docs);
	if (!lista.length) return new Map();
	const l = await b.consultar(`SELECT CODIGO codigo, IFNULL(NOME_FANTASIA, '') fantasia, IFNULL(RAZAO_SOCIAL, '') razao, CNPJ cnpj, IFNULL(ATIVO, 'S') ativo
		FROM ${b.PUB()}.cad_forn WHERE ${SO_DIGITOS('CNPJ')} IN (:l) ORDER BY IFNULL(ATIVO, 'S') = 'N', CODIGO`, { l: lista }, t);
	const mapa = new Map();
	for (const f of l) {
		const d = leitor.digitos(f.cnpj);
		if (!mapa.has(d)) mapa.set(d, { codigo: n(f.codigo), nome: txt(f.fantasia) || txt(f.razao), ativo: f.ativo !== 'N' });
	}
	return mapa;
}

/** Clientes pelo CNPJ/CPF do destinatário (cad_clie.CPF, como TCliente.CreateCNPJ): Map documento → cliente. */
async function clientesPorDocumento(docs, t = null) {
	const lista = unicos(docs);
	if (!lista.length) return new Map();
	const l = await b.consultar(`SELECT CODIGO codigo, IFNULL(NOME, '') nome, IFNULL(CIDADE, '') cidade, IFNULL(ESTADO, '') uf, CPF cpf
		FROM ${b.PUB()}.cad_clie WHERE ${SO_DIGITOS('CPF')} IN (:l) ORDER BY IFNULL(ATIVO, 'S') = 'N', CODIGO`, { l: lista }, t);
	const mapa = new Map();
	for (const c of l) {
		const d = leitor.digitos(c.cpf);
		if (!mapa.has(d)) mapa.set(d, { codigo: n(c.codigo), nome: txt(c.nome), cidade: txt(c.cidade), uf: txt(c.uf) });
	}
	return mapa;
}

/**
 * Títulos que já têm o documento "COB<número>" (o desktop perguntava antes de gravar outro igual, em qualquer empresa e
 * de qualquer fornecedor): Map documento → [{ codigo, empresa, fornecedor, data_lancamento, valor }].
 */
async function titulosExistentes(documentos, t = null) {
	const lista = unicos(documentos);
	if (!lista.length) return new Map();
	const l = await b.consultar(`SELECT CODIGO codigo, DOCUMENTO documento, FILIAL empresa, FORNECEDOR fornecedor,
			DATE_FORMAT(DATA_LANCAMENTO, '%Y-%m-%d') data_lancamento, VALOR valor
		FROM ${b.FIN()}.ct_pagar WHERE DOCUMENTO IN (:l) ORDER BY CODIGO`, { l: lista }, t);
	const mapa = new Map();
	for (const x of l) {
		const chave = txt(x.documento);
		if (!mapa.has(chave)) mapa.set(chave, []);
		mapa.get(chave).push({ codigo: n(x.codigo), empresa: n(x.empresa), fornecedor: n(x.fornecedor), data_lancamento: x.data_lancamento, valor: regras.r2(x.valor) });
	}
	return mapa;
}

/**
 * Conhecimentos já lançados como nota de entrada (transação de entrada tipo H, como o desktop), não cancelados, nas
 * empresas liberadas e — com a transportadora escolhida — dela. O desktop olhava só o número, em qualquer empresa e de
 * qualquer fornecedor. Map número → { nota, empresa }.
 */
async function conhecimentosLancados(req, numeros, transportadora, t = null) {
	const lista = unicos(numeros.map((x) => n(x)));
	if (!lista.length) return new Map();
	const condicao = await filiais.condicao(req, 'nf.FILIAL');
	const porFornecedor = transportadora ? ' AND nf.CODIGO_CLI_FOR = :transportadora' : '';
	const l = await b.consultar(`SELECT nf.CODIGO nota, nf.FILIAL empresa, nf.NUMERO_NF numero
		FROM ${b.PRI()}.cad_nf nf JOIN ${b.PRI()}.transacoes tr ON tr.FILIAL = nf.FILIAL AND tr.CODIGO = nf.TRANSACAO
		WHERE tr.ENT_SAI = 'E' AND tr.TIPO = 'H' AND IFNULL(nf.CANCELADA, 'N') <> 'S'
		  AND nf.NUMERO_NF IN (:lista)${porFornecedor}${condicao}
		ORDER BY nf.CODIGO`, { lista, transportadora: n(transportadora) }, t);
	const mapa = new Map();
	for (const x of l) if (!mapa.has(String(n(x.numero)))) mapa.set(String(n(x.numero)), { nota: n(x.nota), empresa: n(x.empresa) });
	return mapa;
}

/**
 * Casa o arquivo com os cadastros: transportadora (CNPJ do 351 ou, sem ele, do emissor do primeiro conhecimento),
 * empresa (CNPJ do remetente das notas que é de uma empresa liberada), títulos já lançados, conhecimentos já lançados e
 * os clientes dos destinatários. Devolve { sugestoes, documentos } com a situação de cada documento.
 */
async function analisar(req, lido, dados, t = null) {
	const conhecimentos = lido.documentos.flatMap((d) => d.conhecimentos);
	const cnpjTransportadora = lido.transportadora.cnpj || (conhecimentos[0] && conhecimentos[0].cnpj_emissor) || '';
	const [porFornecedor, porCliente, existentes, listaEmpresas] = await Promise.all([
		fornecedoresPorDocumento([cnpjTransportadora], t),
		clientesPorDocumento(conhecimentos.map((c) => c.cnpj_destinatario), t),
		titulosExistentes(lido.documentos.map((d) => regras.documentoTitulo(d.numero)), t),
		empresas(req, t),
	]);
	const transportadora = porFornecedor.get(cnpjTransportadora) || null;
	const lancados = await conhecimentosLancados(req, conhecimentos.map((c) => c.numero), dados.fornecedor || (transportadora && transportadora.codigo), t);

	const remetentes = new Set(conhecimentos.map((c) => c.cnpj_remetente));
	const empresaSugerida = listaEmpresas.find((e) => e.cnpj && remetentes.has(e.cnpj)) || null;

	const vistos = new Set();
	const documentos = lido.documentos.map((d) => {
		const titulo = regras.documentoTitulo(d.numero);
		const repetido = vistos.has(d.numero);
		vistos.add(d.numero);
		const jaLancados = existentes.get(titulo) || [];
		const sit = regras.situacao(d, { repetido, existente: jaLancados.length ? jaLancados : null, confirmarExistentes: dados.confirmar_existentes });
		const fretes = regras.totalFretes(d);
		return {
			...d,
			titulo,
			vencimento_titulo: regras.vencimentoDoDocumento(d, dados.vencimentos),
			total_fretes: fretes,
			diferenca: regras.r2(d.valor - fretes),
			existentes: jaLancados,
			situacao: sit,
			situacao_texto: regras.SITUACOES[sit],
			conhecimentos: d.conhecimentos.map((c) => ({
				...c,
				cliente: porCliente.get(c.cnpj_destinatario) || null,
				lancado: lancados.get(String(n(c.numero))) || null,
			})),
		};
	});
	return {
		sugestoes: {
			fornecedor: transportadora && transportadora.ativo ? { codigo: transportadora.codigo, nome: transportadora.nome } : null,
			empresa: empresaSugerida ? { codigo: empresaSugerida.codigo, nome: empresaSugerida.nome } : null,
		},
		documentos,
	};
}

function resumo(documentos, lido) {
	const aImportar = documentos.filter((d) => d.situacao === 'importar');
	const conhecimentos = documentos.flatMap((d) => d.conhecimentos);
	const somaArquivo = regras.r2(documentos.reduce((s, d) => s + d.valor, 0));
	return {
		documentos: documentos.length,
		importar: aImportar.length,
		existentes: documentos.filter((d) => d.situacao === 'existente').length,
		valor_importar: regras.r2(aImportar.reduce((s, d) => s + d.valor, 0)),
		conhecimentos: conhecimentos.length,
		conhecimentos_lancados: conhecimentos.filter((c) => c.lancado).length,
		total_fretes: regras.r2(conhecimentos.reduce((s, c) => s + c.valor_frete, 0)),
		notas: conhecimentos.reduce((s, c) => s + c.notas.length, 0),
		// Total do registro 355 diferente da soma dos documentos: o arquivo pode ter vindo incompleto
		total_arquivo: lido.total,
		total_confere: !lido.total || regras.r2(lido.total.valor) === somaArquivo,
		erros: lido.erros.length,
	};
}

/** POST /doccob/previa: o que a importação fará, sem gravar. */
async function previa(req, arquivo, corpo = {}) {
	const lido = lerArquivo(arquivo);
	const dados = dadosDoCorpo(corpo);
	if (dados.empresa && !(await filiais.liberada(req, dados.empresa))) {
		throw new ErroDoccob(422, `A empresa ${dados.empresa} não está liberada para você.`);
	}
	const { sugestoes, documentos } = await analisar(req, lido, dados);
	return {
		arquivo: { nome: arquivo.nome, cabecalho: lido.cabecalho, transportadora: lido.transportadora },
		resumo: resumo(documentos, lido),
		sugestoes,
		documentos,
		erros: lido.erros,
	};
}

module.exports = {
	opcoes, contexto, dadosDoCorpo, lerArquivo, analisar, resumo, previa, empresas, fornecedoresPorDocumento, clientesPorDocumento,
	titulosExistentes, conhecimentosLancados,
};
