const b = require('../../financeiro/baixa/banco');
const filiais = require('../../../utils/filiais_usuario');
const ocoren = require('../../vendas/ocoren/importacao');
const leitor = require('./leitor');
const regras = require('./regras');

/*
 * Leituras da importação CONEMB: opções do rodapé "Dados do faturamento" (empresas liberadas, transações de entrada de
 * conhecimento de transporte com as séries, planos, centros de custo, formas e tipos de pagamento), buscas de
 * fornecedor e vendedor, os cadastros conferidos antes de gravar e a prévia do arquivo (sem gravar).
 */

const { ErroConemb, inteiro } = regras;
const MAX_BYTES = 5 * 1024 * 1024;
const n = (v) => Number(v) || 0;
const txt = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const escaparLike = (p) => p.replace(/[\\%_]/g, (c) => '\\' + c);
const SO_DIGITOS = (col) => `REPLACE(REPLACE(REPLACE(${col}, '.', ''), '/', ''), '-', '')`;

/* ---------- Opções ---------- */

async function empresas(req, t = null) {
	const condicao = await filiais.condicao(req, 'E.FILIAL');
	const linhas = await b.consultar(`SELECT E.FILIAL codigo, IFNULL(E.NOME_REDUZ, '') nome FROM ${b.PRI()}.empresas E
		WHERE E.SITUACAO = 'A'${condicao} ORDER BY E.FILIAL`, {}, t);
	return linhas.map((e) => ({ codigo: n(e.codigo), nome: `${String(e.codigo).padStart(2, '0')} - ${txt(e.nome)}` }));
}

/** Transações de entrada de conhecimento de transporte (tipo H) ativas da empresa, com as séries (SERIE1..SERIE5). */
async function transacoes(empresa, t = null, codigo = 0) {
	const filtroCodigo = codigo ? ' AND T.CODIGO = :codigo' : '';
	const linhas = await b.consultar(`SELECT T.CODIGO codigo, IFNULL(T.NOME, '') nome, IFNULL(T.GERA_FINANCEIRO, 'N') gera_financeiro,
			IFNULL(T.CENTRO_CUSTO, 0) plano, T.SERIE1, T.SERIE2, T.SERIE3, T.SERIE4, T.SERIE5
		FROM ${b.PRI()}.transacoes T
		WHERE T.FILIAL = :empresa AND T.ENT_SAI = 'E' AND T.TIPO = 'H' AND IFNULL(T.ATIVA, 'S') <> 'N'${filtroCodigo}
		ORDER BY T.NOME`, { empresa: n(empresa), codigo: n(codigo) }, t);
	const ids = [...new Set(linhas.flatMap((l) => [l.SERIE1, l.SERIE2, l.SERIE3, l.SERIE4, l.SERIE5].map(n)).filter((s) => s > 0))];
	const series = ids.length ? await b.consultar(`SELECT CODIGO codigo, IFNULL(NOME, '') nome, IFNULL(SERIE, '') serie, IFNULL(ORIGEM, '') origem
		FROM ${b.PRI()}.series WHERE FILIAL = :empresa AND CODIGO IN (:ids) ORDER BY NOME`, { empresa: n(empresa), ids }, t) : [];
	return linhas.map((l) => {
		const daTransacao = new Set([l.SERIE1, l.SERIE2, l.SERIE3, l.SERIE4, l.SERIE5].map(n));
		return {
			codigo: n(l.codigo),
			nome: `${l.codigo} - ${txt(l.nome)}`,
			gera_financeiro: l.gera_financeiro === 'S',
			plano: n(l.plano),
			series: series.filter((s) => daTransacao.has(n(s.codigo))).map((s) => ({
				codigo: n(s.codigo), nome: txt(s.nome), serie: txt(s.serie), origem: txt(s.origem),
			})),
		};
	});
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

async function formas(t = null) {
	const l = await b.consultar(`SELECT CODIGO codigo, IFNULL(DESCRICAO, '') nome, IFNULL(NUM_PARCELAS, 0) parcelas,
			IFNULL(DIAS_ENTRADA, 0) dias_entrada, IFNULL(INTERVALO, 0) intervalo
		FROM ${b.PUB()}.cad_fpgt WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY DESCRICAO`, {}, t);
	return l.map((f) => ({ codigo: n(f.codigo), nome: `${f.codigo} - ${txt(f.nome)}`, parcelas: n(f.parcelas), dias_entrada: n(f.dias_entrada), intervalo: n(f.intervalo) }));
}

async function tiposPagamento(t = null) {
	const l = await b.consultar(`SELECT CODIGO codigo, IFNULL(NOME, '') nome FROM ${b.FIN()}.tip_rece
		WHERE IFNULL(ATIVO, 'S') = 'S' ORDER BY NOME`, {}, t);
	return l.map((x) => ({ codigo: n(x.codigo), nome: `${x.codigo} - ${txt(x.nome)}` }));
}

/** GET /conemb/opcoes[?empresa=]: listas do rodapé; com a empresa, também as transações dela. */
async function opcoes(req, q = {}) {
	const [lista, listaPlanos, listaCentros, listaFormas, listaTipos] = await Promise.all([empresas(req), planos(), centrosCusto(), formas(), tiposPagamento()]);
	const empresa = inteiro(q.empresa);
	const resposta = { empresas: lista, planos: listaPlanos, centros_custo: listaCentros, formas: listaFormas, tipos_pagamento: listaTipos };
	if (empresa) {
		if (!lista.some((e) => e.codigo === empresa)) throw new ErroConemb(422, `A empresa ${empresa} não está ativa ou não está liberada para você.`);
		resposta.transacoes = await transacoes(empresa);
	}
	return resposta;
}

/* ---------- Buscas ---------- */

const limite = (q) => Math.min(Math.max(parseInt(q.limit, 10) || 30, 1), 100);

/** Fornecedores ativos por código, nome, fantasia ou CNPJ (com ou sem máscara). */
async function fornecedores(q = {}) {
	const texto = String(q.texto ?? '').trim();
	const repl = {};
	const where = ["IFNULL(F.ATIVO, 'S') <> 'N'"];
	if (texto) {
		repl.texto = `%${escaparLike(texto)}%`;
		repl.codigo = parseInt(texto, 10) || -1;
		repl.doc = `%${escaparLike(leitor.digitos(texto)) || '#'}%`;
		where.push(`(F.CODIGO = :codigo OR F.RAZAO_SOCIAL LIKE :texto OR F.NOME_FANTASIA LIKE :texto OR ${SO_DIGITOS('F.CNPJ')} LIKE :doc)`);
	}
	const l = await b.consultar(`SELECT F.CODIGO codigo, IFNULL(F.RAZAO_SOCIAL, '') razao, IFNULL(F.NOME_FANTASIA, '') fantasia, IFNULL(F.CNPJ, '') cnpj,
			IFNULL(F.CIDADE, '') cidade, IFNULL(F.ESTADO, '') uf
		FROM ${b.PUB()}.cad_forn F WHERE ${where.join(' AND ')} ORDER BY F.RAZAO_SOCIAL LIMIT ${limite(q)}`, repl);
	return l.map((f) => ({ codigo: n(f.codigo), nome: txt(f.fantasia) || txt(f.razao), razao: txt(f.razao), cnpj: txt(f.cnpj), cidade: txt(f.cidade), uf: txt(f.uf) }));
}

/** Colaboradores (vendedor/comprador) ativos por código, nome ou apelido. */
async function vendedores(q = {}) {
	const texto = String(q.texto ?? '').trim();
	const repl = {};
	const where = ["IFNULL(V.ATIVO, 'S') <> 'N'"];
	if (texto) {
		repl.texto = `%${escaparLike(texto)}%`;
		repl.codigo = parseInt(texto, 10) || -1;
		where.push('(V.CODIGO = :codigo OR V.NOME LIKE :texto OR V.APELIDO LIKE :texto)');
	}
	const l = await b.consultar(`SELECT V.CODIGO codigo, IFNULL(V.NOME, '') nome, IFNULL(V.APELIDO, '') apelido
		FROM ${b.PUB()}.cad_vend V WHERE ${where.join(' AND ')} ORDER BY V.NOME LIMIT ${limite(q)}`, repl);
	return l.map((v) => ({ codigo: n(v.codigo), nome: txt(v.apelido) || txt(v.nome), completo: txt(v.nome) }));
}

/* ---------- Cadastros conferidos ---------- */

async function fornecedor(codigo, t = null) {
	if (!inteiro(codigo)) return null;
	const [f] = await b.consultar(`SELECT CODIGO codigo, IFNULL(NOME_FANTASIA, '') fantasia, IFNULL(RAZAO_SOCIAL, '') razao, IFNULL(ATIVO, 'S') ativo,
			IFNULL(ENDERECO, '') endereco, IFNULL(NUMERO, '') numero, IFNULL(COMPLEMENTO, '') complemento, IFNULL(BAIRRO, '') bairro,
			IFNULL(CIDADE, '') cidade, IFNULL(ESTADO, '') estado, IFNULL(CEP, '') cep, IFNULL(COD_CIDADE_IBGE, '') ibge
		FROM ${b.PUB()}.cad_forn WHERE CODIGO = :c`, { c: inteiro(codigo) }, t);
	if (!f) return null;
	return {
		codigo: n(f.codigo), nome: txt(f.fantasia) || txt(f.razao), ativo: f.ativo !== 'N',
		endereco: { endereco: txt(f.endereco), numero: txt(f.numero), complemento: txt(f.complemento), bairro: txt(f.bairro), cidade: txt(f.cidade), estado: txt(f.estado), cep: txt(f.cep), ibge: txt(f.ibge) },
	};
}

async function vendedor(codigo, t = null) {
	if (!inteiro(codigo)) return null;
	const [v] = await b.consultar(`SELECT CODIGO codigo, IFNULL(APELIDO, '') apelido, IFNULL(NOME, '') nome FROM ${b.PUB()}.cad_vend WHERE CODIGO = :c`, { c: inteiro(codigo) }, t);
	return v ? { codigo: n(v.codigo), nome: txt(v.apelido) || txt(v.nome) } : null;
}

async function umDaLista(sql, codigo, t) {
	if (!inteiro(codigo)) return null;
	const [r] = await b.consultar(sql, { c: inteiro(codigo) }, t);
	return r || null;
}

/** Tudo o que o rodapé aponta, lido do banco para conferir antes de gravar (e para a prévia). */
async function contexto(req, dados, t = null) {
	const empresa = inteiro(dados.empresa);
	const empresaLiberada = empresa ? (await empresas(req, t)).some((e) => e.codigo === empresa) : false;
	const [transacao] = empresa && inteiro(dados.transacao) ? await transacoes(empresa, t, inteiro(dados.transacao)) : [];
	const serie = transacao ? transacao.series.find((s) => s.codigo === inteiro(dados.serie)) || null : null;
	const [forn, remetente, vend, plano, centro, forma, tipoPagamento] = await Promise.all([
		fornecedor(dados.fornecedor, t),
		fornecedor(dados.remetente, t),
		vendedor(dados.vendedor, t),
		umDaLista(`SELECT CODIGO codigo FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :c AND TIPO = 'O' AND IFNULL(ATIVO, 'S') = 'S'`, dados.plano, t),
		umDaLista(`SELECT CODIGO codigo FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c AND IFNULL(ATIVO, 'S') = 'S'`, dados.centro_custo, t),
		umDaLista(`SELECT CODIGO codigo, IFNULL(NUM_PARCELAS, 0) parcelas, IFNULL(DIAS_ENTRADA, 0) dias_entrada, IFNULL(INTERVALO, 0) intervalo FROM ${b.PUB()}.cad_fpgt WHERE CODIGO = :c`, dados.forma, t),
		umDaLista(`SELECT CODIGO codigo FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c AND IFNULL(ATIVO, 'S') = 'S'`, dados.tipo_pagamento, t),
	]);
	return {
		empresaLiberada, transacao: transacao || null, serie,
		fornecedor: forn && forn.ativo ? forn : null, remetente, vendedor: vend, plano, centro, forma, tipoPagamento,
	};
}

/** Dados do rodapé enviados pela tela, só com números. */
function dadosDoCorpo(corpo = {}) {
	const d = corpo.dados || corpo;
	return {
		empresa: inteiro(d.empresa), transacao: inteiro(d.transacao), serie: inteiro(d.serie), fornecedor: inteiro(d.fornecedor),
		remetente: inteiro(d.remetente), vendedor: inteiro(d.vendedor), plano: inteiro(d.plano), centro_custo: inteiro(d.centro_custo),
		forma: inteiro(d.forma), tipo_pagamento: inteiro(d.tipo_pagamento),
	};
}

/* ---------- Arquivo ---------- */

function lerArquivo({ nome, buffer }) {
	if (!buffer || !buffer.length) throw new ErroConemb(422, 'O arquivo está vazio.');
	if (buffer.length > MAX_BYTES) throw new ErroConemb(422, 'O arquivo passa de 5 MB.');
	const lido = leitor.ler(buffer);
	if (!lido.conhecimentos.length) {
		const motivos = lido.erros.slice(0, 10).map((e) => `Linha ${e.linha}: ${e.mensagem}`);
		throw new ErroConemb(422, `O arquivo ${nome || ''} não tem nenhum conhecimento (registro 322) válido.${motivos.length ? `<br>${motivos.join('<br>')}` : ''}`, { erros: lido.erros });
	}
	return lido;
}

/** Fornecedores pelo CNPJ/CPF (só dígitos): Map documento → { codigo, nome }. */
async function fornecedoresPorDocumento(docs, t = null) {
	const lista = [...new Set(docs.filter((d) => d && (d.length === 14 || d.length === 11)))];
	if (!lista.length) return new Map();
	const l = await b.consultar(`SELECT CODIGO codigo, IFNULL(NOME_FANTASIA, '') fantasia, IFNULL(RAZAO_SOCIAL, '') razao, CNPJ cnpj
		FROM ${b.PUB()}.cad_forn WHERE ${SO_DIGITOS('CNPJ')} IN (:l) ORDER BY IFNULL(ATIVO, 'S') = 'N', CODIGO`, { l: lista }, t);
	const mapa = new Map();
	for (const f of l) {
		const d = leitor.digitos(f.cnpj);
		if (!mapa.has(d)) mapa.set(d, { codigo: n(f.codigo), nome: txt(f.fantasia) || txt(f.razao) });
	}
	return mapa;
}

/**
 * Conhecimento já lançado: mesma empresa, série e número do mesmo fornecedor (o desktop olhava só empresa, série e
 * número e pulava o conhecimento de outra transportadora com o mesmo número) ou a mesma chave de acesso do CT-e.
 */
async function existente({ empresa, serie, numero, fornecedores: forns, chave }, t = null) {
	const codigos = [...new Set(forns.filter((f) => f > 0))];
	const porNumero = codigos.length ? 'n.CODIGO_CLI_FOR IN (:forns)' : '1 = 1';
	const [r] = await b.consultar(`SELECT n.CODIGO codigo, IFNULL(s.NOME, '') serie_nome, n.NUMERO_NF numero, IFNULL(n.CANCELADA, 'N') cancelada
		FROM ${b.PRI()}.cad_nf n LEFT JOIN ${b.PRI()}.series s ON s.CODIGO = n.SERIE AND s.FILIAL = n.FILIAL
		WHERE n.FILIAL = :empresa AND ((n.SERIE = :serie AND n.NUMERO_NF = :numero AND ${porNumero})${chave ? ' OR n.CHAVE_NFE = :chave' : ''})
		ORDER BY n.CODIGO LIMIT 1`, { empresa, serie, numero: n(numero), forns: codigos, chave: chave || '' }, t);
	return r ? { codigo: n(r.codigo), rotulo: regras.rotulo(r.serie_nome, r.numero), cancelada: r.cancelada === 'S' } : null;
}

/** Notas da transportadora (emitente) na empresa com o número do conhecimento: próprias e não canceladas. */
async function notasDaTransportadora({ empresa, transportadora, numero, serie }, t = null) {
	const l = await b.consultar(`SELECT n.CODIGO nota, n.FILIAL filial, n.NUMERO_NF numero, TRIM(IFNULL(s.SERIE, '')) serie, IFNULL(n.PEDIDO, 0) pedido
		FROM ${b.PRI()}.cad_nf n JOIN ${b.PRI()}.series s ON s.CODIGO = n.SERIE AND s.FILIAL = n.FILIAL
		WHERE n.FILIAL = :empresa AND n.NUMERO_NF = :numero AND n.TRANSPORTADORA = :transportadora
		  AND s.ORIGEM = 'P' AND IFNULL(n.CANCELADA, 'N') <> 'S'`, { empresa, numero: n(numero), transportadora }, t);
	return l.filter((x) => ocoren.serieIgual(serie, x.serie)).map((x) => ({ nota: n(x.nota), filial: n(x.filial), numero: n(x.numero), pedido: n(x.pedido) }));
}

/**
 * Casa cada conhecimento com os cadastros: emitente e embarcador pelo CNPJ (sugestão do fornecedor e do embarcador do
 * rodapé, como o desktop), conhecimento já lançado e as notas (só com empresa e série escolhidas e emitente encontrado).
 */
async function analisar(lido, dados, t = null) {
	const docs = lido.conhecimentos.flatMap((c) => [c.cnpj_emissor, c.cnpj_embarcador]);
	const porDoc = await fornecedoresPorDocumento(docs, t);
	const linhas = [];
	for (const c of lido.conhecimentos) {
		const emitente = porDoc.get(c.cnpj_emissor) || null;
		const remetente = porDoc.get(c.cnpj_embarcador) || null;
		const linha = { ...c, emitente, remetente, existente: null, notas: c.notas.map((x) => ({ ...x, situacao: 'P', mensagem: '' })) };
		if (dados.empresa && dados.serie) {
			linha.existente = await existente({
				empresa: dados.empresa, serie: dados.serie, numero: c.numero, chave: c.chave_cte,
				fornecedores: [dados.fornecedor, emitente && emitente.codigo],
			}, t);
		}
		if (dados.empresa && emitente) {
			for (const nota of linha.notas) {
				const achadas = await notasDaTransportadora({ empresa: dados.empresa, transportadora: emitente.codigo, numero: nota.numero, serie: nota.serie }, t);
				if (achadas.length === 1) Object.assign(nota, { situacao: 'E', nota_id: achadas[0].nota, pedido: achadas[0].pedido, filial: achadas[0].filial });
				else if (achadas.length > 1) Object.assign(nota, { situacao: 'M', mensagem: 'Mais de uma nota com este número para a transportadora: não é vinculada.' });
				else Object.assign(nota, { situacao: 'N', mensagem: 'Nota da transportadora não encontrada nesta empresa.' });
			}
		} else if (!emitente) {
			linha.notas.forEach((x) => Object.assign(x, { situacao: 'S', mensagem: 'Emitente sem cadastro de fornecedor: as notas não são vinculadas.' }));
		}
		linhas.push(linha);
	}
	return linhas;
}

const SITUACOES_NOTA = { E: 'Encontrada', N: 'Não encontrada', M: 'Mais de uma nota', S: 'Emitente sem cadastro', P: 'Escolha a empresa' };

function resumo(linhas, lido) {
	return {
		conhecimentos: linhas.length,
		importar: linhas.filter((l) => !l.existente).length,
		existentes: linhas.filter((l) => l.existente).length,
		valor_frete: regras.r2(linhas.filter((l) => !l.existente).reduce((s, l) => s + l.valor_frete, 0)),
		notas: linhas.reduce((s, l) => s + l.notas.length, 0),
		notas_encontradas: linhas.reduce((s, l) => s + l.notas.filter((x) => x.situacao === 'E').length, 0),
		erros: lido.erros.length,
	};
}

/** Primeiro emitente e primeiro embarcador com cadastro: sugestões do rodapé (o desktop preenchia assim). */
function sugestoes(linhas) {
	const emitente = linhas.find((l) => l.emitente);
	const remetente = linhas.find((l) => l.remetente);
	return { fornecedor: emitente ? emitente.emitente : null, remetente: remetente ? remetente.remetente : null };
}

/** POST /conemb/previa: o que a importação fará, sem gravar. */
async function previa(req, arquivo, corpo = {}) {
	const lido = lerArquivo(arquivo);
	const dados = dadosDoCorpo(corpo);
	if (dados.empresa && !(await filiais.liberada(req, dados.empresa))) {
		throw new ErroConemb(422, `A empresa ${dados.empresa} não está liberada para você.`);
	}
	const linhas = await analisar(lido, dados);
	return {
		arquivo: { nome: arquivo.nome, cabecalho: lido.cabecalho, transportadora: lido.transportadora },
		resumo: resumo(linhas, lido),
		sugestoes: sugestoes(linhas),
		linhas: linhas.map((l) => ({ ...l, notas: l.notas.map((x) => ({ ...x, situacao_texto: SITUACOES_NOTA[x.situacao] })) })),
		erros: lido.erros,
	};
}

module.exports = {
	opcoes, fornecedores, vendedores, contexto, dadosDoCorpo, lerArquivo, analisar, previa, existente, notasDaTransportadora,
	fornecedoresPorDocumento, resumo, SITUACOES_NOTA,
	// Também no lançamento do CT-e recebido (services/compra/documento_recebido/cte.js)
	empresas, planos, centrosCusto, tiposPagamento, fornecedor,
};
