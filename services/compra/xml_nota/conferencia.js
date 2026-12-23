const { PRI, PUB, db_principal, consultar, num, texto, maiuscula, casas } = require('./banco');
const Empresa = require('../../../models/parametro/empresa');
const Transacoes = require('../../../models/geral/transacoes');
const documentos = require('../../../utils/documentos');
const filiais = require('../../../utils/filiais_usuario');
const { TIPO_PADRAO, TIPOS } = require('../../../utils/produto_tipos');
const codigosFiscais = require('../../fiscal/tributacao/codigos');
const unidadesEstoque = require('../../estoque/unidades');
const precos = require('../../precos');
const pedidoNaNota = require('../pedido_na_nota');
const { lerNota, ErroXml } = require('./leitura');
const impostos = require('./impostos');
const casamento = require('./casamento');

/*
 * Conferência do XML antes de preencher a nota de entrada (POST /faturamentos/entrada/xml, só leitura): diz se a nota pode
 * entrar, quem é o fornecedor, que produto e unidade é cada item e o que falta resolver. A tela chama de novo a cada
 * escolha; nada fica guardado entre as chamadas. Ao salvar, a API lê o XML outra vez (gravacao.js).
 */

const reais = (v) => `R$ ${num(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ncmFormatado = (n) => (/^\d{8}$/.test(n) ? n.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1.$2.$3') : n);

/* ------------------------------------------------------------------ leituras usadas também ao gravar */

async function lerTransacao(codigo, filial) {
	const t = await Transacoes.findOne({ where: { codigo: num(codigo), filial: num(filial) } }) || await Transacoes.findOne({ where: { codigo: num(codigo) } });
	return t ? t.get({ plain: true }) : null;
}

const SEM_MASCARA = (coluna) => `UPPER(REPLACE(REPLACE(REPLACE(REPLACE(${coluna}, '.', ''), '/', ''), '-', ''), ' ', ''))`;
/** Fornecedores com o CNPJ/CPF, os ativos primeiro. */
async function fornecedoresDoDocumento(documento, transaction = null) {
	if (!documentos.valido(documento)) return [];
	const linhas = await consultar(`SELECT CODIGO, TRIM(RAZAO_SOCIAL) RAZAO_SOCIAL, TRIM(NOME_FANTASIA) NOME_FANTASIA, TRIM(ESTADO) ESTADO, TRIM(INSCRICAO) INSCRICAO, ATIVO
		FROM ${PUB()}.cad_forn WHERE ${SEM_MASCARA('CNPJ')} = :documento ORDER BY ATIVO <> 'S', CODIGO`, { documento }, transaction);
	return linhas.map((f) => ({ codigo: num(f.CODIGO), nome: texto(f.NOME_FANTASIA) || texto(f.RAZAO_SOCIAL), razao_social: texto(f.RAZAO_SOCIAL), estado: maiuscula(f.ESTADO), inscricao: texto(f.INSCRICAO), ativo: maiuscula(f.ATIVO) !== 'N' }));
}

/** Nota já lançada com a chave na mesma empresa (não cancelada). */
async function notaComAChave(chave, filial) {
	const [n] = await consultar(`SELECT CODIGO, NUMERO_NF FROM ${PRI()}.cad_nf WHERE CHAVE_NFE = :chave AND FILIAL = :filial AND CANCELADA <> 'S' LIMIT 1`, { chave, filial });
	return n || null;
}

/** Parâmetros do sistema que a importação usa e, com a empresa, o da modalidade de frete (que é dela). */
async function parametros(filial = 0) {
	const [p] = await consultar(`SELECT * FROM ${PRI()}.parametros LIMIT 1`);
	const [e] = filial ? await consultar(`SELECT IMPORTAR_MODALIDADE_FRETE_XML F FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial }) : [];
	const s = (c) => maiuscula(p && p[c]) === 'S';
	return {
		atualizar_ncm: s('ATUALIZAR_NCM_PRODUTO'), atualizar_barras: s('ATUALIZAR_COD_BARRAS_PRODUTO'), barras_repetido: s('CODIGO_BARRA_REPETIDO'),
		frete_do_xml: maiuscula(e && e.F) === 'S', controle_lote: maiuscula(p && p.CONTR_LOTE_SERIE) || 'L',
	};
}

/** Empresa do destinatário: '' quando é a da nota; senão a frase da confirmação (decisão 8). Pura. */
function conferirDestinatario(nota, cnpjEmpresa, nomeEmpresa) {
	const doc = nota.destinatario.documento;
	if (doc && doc === documentos.limpar(cnpjEmpresa)) return '';
	return `A nota foi emitida para ${nota.destinatario.razao_social || 'outro destinatário'}${doc ? ` (${documentos.formatar(doc)})` : ''}, e não para ${String(nomeEmpresa).replace(/\.$/, '')}.`;
}

/* ------------------------------------------------------------------ CFOP */

/** CFOP da entrada: relação da transação pelo final do CFOP do XML; sem ela, o próprio final. Pura. */
function cfopDaEntrada(cfopXml, relacao, { ufEmitente, ufEmpresa }) {
	const final = String(cfopXml || '').slice(-3);
	const regra = relacao.get(Number(final));
	const prefixo = ufEmitente === 'EX' || ufEmpresa === 'EX' ? '3' : ufEmitente && ufEmpresa && ufEmitente !== ufEmpresa ? '2' : '1';
	return { cfop: final.length === 3 ? `${prefixo}.${regra || final}` : '', relacionado: !!regra };
}

async function relacaoCfop(transacao, filial, finais) {
	if (!finais.length) return new Map();
	const linhas = await consultar(`SELECT r.CFOP_DESTINO D, rc.CFOP C FROM ${PRI()}.relacao_cfop_transacao r
		JOIN ${PUB()}.regras_cfop rc ON rc.CODIGO = r.CFOP_ORIGEM
		WHERE r.FILIAL = :filial AND r.CODIGO_TRANSACAO = :transacao AND r.CFOP_DESTINO IN (:finais)${maiuscula(transacao.tipo) === 'H' ? " AND rc.ENT_SAI = 'E'" : ''}
		ORDER BY r.ID DESC`, { filial: num(filial), transacao: num(transacao.codigo), finais });
	return new Map(linhas.map((l) => [num(l.D), String(l.C || '').replace(/\D/g, '').slice(-3)]).filter(([, c]) => c.length === 3));
}

/* ------------------------------------------------------------------ pedidos de compra */

/**
 * Liga os itens do XML aos itens dos pedidos pelo produto, dividindo a linha quando ela passa do saldo de um item. O que
 * sobra fica sem pedido. Pura. Devolve, por item, as linhas [{ quantidade, pedido|null }].
 */
function ligarPedidos(itens, itensPedido) {
	const saldos = itensPedido.filter((p) => p.disponivel > 0).map((p) => ({ ...p, resto: casas(p.disponivel * p.fator_qtde, 7) }));
	return itens.map((i) => {
		if (!i.produto || !i.unidade) return [{ quantidade: i.quantidade, pedido: null }];
		const fator = num(i.unidade.fator_qtde) || 1;
		const inteira = maiuscula(i.unidade.fracionavel) === 'N';
		const linhas = [];
		let falta = i.quantidade;
		for (const s of saldos.filter((x) => x.produto === i.produto.codigo)) {
			if (!(falta > 0) || !(s.resto > 0)) continue;
			let leva = Math.min(falta, casas(s.resto / fator, 7));
			if (leva < falta) leva = inteira ? Math.floor(leva + 1e-7) : Math.floor(leva * 1e4 + 1e-6) / 1e4;
			if (!(leva > 0)) continue;
			linhas.push({ quantidade: leva, pedido: { codigo: s.pedido, item: s.item } });
			s.resto = casas(s.resto - leva * fator, 7);
			falta = casas(falta - leva, 7);
		}
		if (falta > 0) linhas.push({ quantidade: falta, pedido: null });
		return linhas;
	});
}

/** Lotes do item repartidos em sequência entre as linhas dele. Pura. */
function repartirLotes(lotes, linhas) {
	const restos = lotes.map((l) => ({ ...l }));
	return linhas.map((linha) => {
		let falta = linha.quantidade;
		const levados = [];
		for (const l of restos) {
			const leva = Math.min(falta, l.quantidade);
			if (!(leva > 0)) continue;
			levados.push({ ...l, quantidade: casas(leva, 7) });
			l.quantidade = casas(l.quantidade - leva, 7);
			falta = casas(falta - leva, 7);
		}
		return levados;
	});
}

/** Pedidos deste fornecedor citados no XML (xPed). */
async function pedidosCitados(nota, fornecedor, filial) {
	const numeros = [...new Set(nota.itens.map((i) => i.pedido).filter((p) => /^\d{1,9}$/.test(p)).map(Number))].filter(Boolean);
	if (!numeros.length || !fornecedor) return [];
	const linhas = await consultar(`SELECT CODIGO FROM ${PRI()}.cad_comp WHERE CODIGO IN (:numeros) AND FORNECEDOR = :fornecedor AND FILIAL IN (0, :filial) AND SITUACAO IN ('AI', 'AP', 'FP')`,
		{ numeros, fornecedor, filial });
	return linhas.map((l) => num(l.CODIGO));
}

/* ------------------------------------------------------------------ conferência */

/** Sugestão do produto novo com os dados do XML. */
function sugestaoProduto(item, m, { classes, unidades, tiposProd }) {
	const aceita = (t) => String(tiposProd || '').charAt(t).toUpperCase() !== 'N';
	const tipo = aceita(TIPO_PADRAO) ? TIPO_PADRAO : [...Array(12).keys()].find(aceita);
	const unidade = casamento.unidadePelaSigla(unidades, m.unidade);
	const classe = classes.get(item.ncm);
	return {
		descricao: item.descricao.slice(0, 150), tipo: tipo === undefined ? TIPO_PADRAO : tipo, class_fiscal: classe ? classe.codigo : 0, ncm: classe ? classe.ncm : ncmFormatado(item.ncm),
		codunid: unidade ? unidade.codunid : 0, unidade: unidade ? unidade.sigla : '', num_fabricante: m.gtin, cest: /^\d{7}$/.test(item.cest) ? item.cest : '',
		origem: origemDaEntrada(item.icms && item.icms.origem), contr_lote_serie: item.lotes.length ? 'S' : 'N',
	};
}
/** Origem da mercadoria para quem compra: importação direta do fornecedor (1, 6) vira adquirida no mercado interno (2, 7). */
const origemDaEntrada = (o) => ({ 1: '2', 6: '7' }[o] || (/^[0-8]$/.test(String(o || '')) ? String(o) : '0'));

async function classesFiscais(ncms) {
	const lista = [...new Set(ncms.filter((n) => /^\d{8}$/.test(n)))];
	if (!lista.length) return new Map();
	const linhas = await consultar(`SELECT CODIGO, TRIM(NCM) NCM FROM ${PUB()}.class_fiscal WHERE NCM IN (:lista) ORDER BY EX DESC, CODIGO DESC`, { lista: [...lista, ...lista.map(ncmFormatado)] });
	return new Map(linhas.map((c) => [texto(c.NCM).replace(/\D/g, ''), { codigo: num(c.CODIGO), ncm: texto(c.NCM) }]));
}

const unidadesDoCadastro = async () => (await consultar(`SELECT CODIGO, TRIM(SIGLA) SIGLA, TRIM(DESCRICAO) DESCRICAO FROM ${PUB()}.cad_unid WHERE COALESCE(ATIVO, 'S') <> 'N' ORDER BY CODIGO`))
	.map((u) => ({ codunid: num(u.CODIGO), sigla: texto(u.SIGLA), descricao: texto(u.DESCRICAO) }));

/** Desconto e impostos do item repartidos entre as linhas dele, sem perder centavo. Pura. */
function repartirValores(x, linhas, tributos) {
	if (linhas.length === 1) return [{ desconto: x.desconto, tributos }];
	return impostos.dividirValores({ desconto: x.desconto, valores: (tributos && tributos.valores) || {} }, linhas.map((l) => l.quantidade))
		.map((p) => ({ desconto: p.desconto, tributos: tributos && { ...tributos, valores: p.valores } }));
}

/** Problemas do produto novo e da unidade nova escolhidos na tela: os mesmos que impediriam salvar. */
async function conferirNovos(itens) {
	const { conferirProdutoNovo, conferirUnidadeNova } = require('./gravacao');
	return Promise.all(itens.map(async (i) => {
		const erros = [];
		if (i.novo) await conferirProdutoNovo(i.novo, '', erros);
		else if (i.produto && i.unidade_nova) await conferirUnidadeNova(i.unidade_nova, i.produto.codigo, '', erros);
		return erros.map((e) => e.replace(/^: (produto novo — )?/, '')).map((e) => e.charAt(0).toUpperCase() + e.slice(1));
	}));
}

/** Por que o produto não pode entrar nesta nota pela web ('' = pode). Pura. */
function impedimento(produto, transacao, bloqueados) {
	if (produto.grade > 0) return 'Produto com grade: lance a nota pelo MaestriaTech desktop.';
	if (String(transacao.tipos_prod || '').charAt(produto.tipo).toUpperCase() === 'N') return 'A transação não aceita este tipo de produto.';
	if (bloqueados.has(produto.codigo)) return 'Produto bloqueado para recálculo de preço: desbloqueie em Compras > Custos e preços > Desbloqueio de produtos.';
	return '';
}

/** Produto e unidade de cada item, com o que a pessoa já escolheu na tela. */
async function resolverItens(nota, escolhas, { transacao, fornecedor, propria }) {
	const tributavel = num(transacao.unidade_medida_importacao) === 1;
	const [indices, classes, cadastroUnidades] = await Promise.all([
		casamento.carregarIndices(nota.itens, { fornecedor, propria }), classesFiscais(nota.itens.map((i) => i.ncm)), unidadesDoCadastro(),
	]);
	const itens = nota.itens.map((x) => {
		const m = casamento.medida(x, tributavel);
		const e = (escolhas && escolhas[x.item]) || {};
		const achado = casamento.escolher(x, [...new Set([x.comercial.gtin, x.tributavel.gtin])].filter(Boolean), indices);
		const certo = [casamento.SITUACAO.RELACIONADO, casamento.SITUACAO.ENCONTRADO].includes(achado.situacao);
		const escolhido = num(e.produto_id);
		return { x, m, e, achado, codigo: e.produto_novo ? 0 : escolhido || (certo ? achado.produtos[0] : 0), escolhido: !!escolhido };
	});
	const codigos = itens.flatMap((i) => [i.codigo, ...i.achado.produtos]);
	const produtos = await casamento.lerProdutos(codigos);
	const unidades = await unidadesEstoque.doProdutos(db_principal, codigos, { uso: 'entrada' });
	const bloqueados = new Set(precos.bloqueio.transacaoConfere(transacao) ? (await precos.bloqueio.bloqueados(codigos.filter(Boolean))).map((p) => num(p.codigo)) : []);
	return itens.map(({ x, m, e, achado, codigo, escolhido }) => {
		const produto = produtos.get(codigo) || null;
		const lista = produto ? unidades.get(codigo) || [] : [];
		let unidade = null;
		if (produto) {
			const daBarra = m.gtin ? indices.unidades.get(`${codigo}:${m.gtin}`) : 0;
			unidade = e.unidade_id ? lista.find((u) => u.id === num(e.unidade_id)) : lista.find((u) => u.id === daBarra) || casamento.unidadePelaSigla(lista, m.unidade);
			if (e.unidade_nova && num(e.unidade_nova.fator_qtde) > 0) {
				const nova = cadastroUnidades.find((u) => u.codunid === num(e.unidade_nova.codunid));
				if (nova && !e.unidade_id) unidade = { id: null, sigla: nova.sigla, fator_qtde: num(e.unidade_nova.fator_qtde), fracionavel: 'S', nova: true };
			}
			if (!lista.length) unidade = { id: null, sigla: m.unidade || 'UN', fator_qtde: 1, fracionavel: 'S' };
		}
		return {
			xml: x, medida: m, produto, unidades: lista, unidade: unidade || null, novo: e.produto_novo || null, unidade_nova: e.unidade_nova && !e.unidade_id ? e.unidade_nova : null,
			situacao: escolhido && produto ? 'escolhido' : e.produto_novo ? 'novo' : achado.situacao, origem: achado.origem,
			candidatos: achado.produtos.map((c) => produtos.get(c)).filter(Boolean),
			impedimento: produto ? impedimento(produto, transacao, bloqueados) : '',
			sugestao: produto ? null : sugestaoProduto(x, m, { classes, unidades: cadastroUnidades, tiposProd: transacao.tipos_prod }),
		};
	});
}

/** Avisos do item que não impedem a nota. Pura. */
function avisosDoItem(i, { parametros: p, cfop, pelaRegra }) {
	const avisos = [];
	const { xml: x, produto } = i;
	if (!pelaRegra && !cfop.relacionado) avisos.push(`CFOP ${x.cfop} sem relação cadastrada na transação: confira o CFOP da entrada.`);
	if (!x.icms) avisos.push('O XML não tem o ICMS do item: vale a regra fiscal da transação.');
	if (!x.compoe_total) avisos.push('O valor deste item não faz parte do total da nota do fornecedor.');
	if (produto) {
		if (!produto.ativo) avisos.push('O produto está inativo no cadastro.');
		const ncmProduto = produto.ncm.replace(/\D/g, '');
		if (x.ncm && ncmProduto && ncmProduto !== x.ncm) avisos.push(`NCM do XML ${ncmFormatado(x.ncm)} e do cadastro ${produto.ncm}${p.atualizar_ncm ? ': o cadastro será atualizado se o NCM existir no MaestriaTech' : ''}.`);
		const origem = origemDaEntrada(x.icms && x.icms.origem);
		if (x.icms && produto.origem && produto.origem !== origem) avisos.push(`Origem da mercadoria: ${origem} pelo XML e ${produto.origem} no cadastro.`);
	}
	return avisos;
}

/** Dados do emitente para o cadastro do fornecedor (decisão 9). Pura. */
function dadosFornecedor(emitente) {
	const e = emitente.endereco;
	return {
		tipo: emitente.fisica ? 'F' : 'J', documento: documentos.formatar(emitente.documento), razao_social: emitente.razao_social, nome_fantasia: emitente.nome_fantasia || emitente.razao_social,
		inscricao: emitente.inscricao, simples: emitente.simples, telefone: e.telefone, email: emitente.email, cep: e.cep, logradouro: e.logradouro, numero: e.numero,
		complemento: e.complemento, bairro: e.bairro, cidade: e.cidade, estado: e.uf, codigo_ibge: e.codigo_ibge,
	};
}

/**
 * Confere o XML. corpo: { xml, filial, transacao, itens: { nItem: { produto_id, unidade_id, unidade_nova, produto_novo } },
 * pedidos: [códigos] } — sem `pedidos`, valem os citados no XML.
 */
async function conferir(corpo, { req }) {
	const filial = num(corpo.filial);
	const nota = lerNota(corpo.xml);
	if (!filial || !num(corpo.transacao)) throw new ErroXml('Escolha a empresa e a transação antes de importar o XML.');
	const [empresa, transacao, p] = await Promise.all([Empresa.findOne({ where: { codigo: filial } }), lerTransacao(corpo.transacao, filial), parametros(filial)]);
	if (!empresa || !(await filiais.liberada(req, filial))) throw new ErroXml('Empresa não encontrada.', 404);
	if (!transacao) throw new ErroXml('Transação não encontrada.', 404);
	if (maiuscula(transacao.ent_sai) !== 'E') throw new ErroXml('A transação não é de entrada.');
	if (maiuscula(transacao.produtos) === 'N') throw new ErroXml('A transação não trabalha com produtos.');
	const lancada = await notaComAChave(nota.chave, filial);
	if (lancada) throw new ErroXml(`Esta NF-e já foi lançada nesta empresa: nota nº ${lancada.NUMERO_NF} (código ${lancada.CODIGO}).`, 409);

	const avisos = [];
	const confirmacoes = [];
	if (nota.homologacao) avisos.push('O XML é de homologação (teste), sem valor fiscal.');
	else if (!nota.autorizada) avisos.push('O XML não tem o protocolo de autorização da SEFAZ: confira se a nota é válida.');
	if (nota.finalidade === '4') avisos.push('É uma nota de devolução: confira a transação escolhida.');
	const nomeEmpresa = texto(empresa.nome_reduz) || texto(empresa.razao_social);
	const outroDestinatario = conferirDestinatario(nota, empresa.cnpj, nomeEmpresa);
	if (outroDestinatario) confirmacoes.push({ campo: 'destinatario', mensagem: outroDestinatario });

	const encontrados = await fornecedoresDoDocumento(nota.emitente.documento);
	const semZeros = (v) => String(v || '').replace(/\D/g, '').replace(/^0+/, '');
	const fornecedor = encontrados.find((f) => f.ativo && semZeros(f.inscricao) && semZeros(f.inscricao) === semZeros(nota.emitente.inscricao)) || encontrados[0] || null;
	if (fornecedor && !fornecedor.ativo) avisos.push(`O fornecedor ${fornecedor.codigo} - ${fornecedor.nome} está inativo no cadastro.`);
	if (encontrados.length > 1) avisos.push(`Há ${encontrados.length} fornecedores com este CNPJ/CPF: foi usado o ${fornecedor.codigo} - ${fornecedor.nome}.`);

	const propria = nota.emitente.documento === documentos.limpar(empresa.cnpj);
	const itens = await resolverItens(nota, corpo.itens, { transacao, fornecedor: fornecedor ? fornecedor.codigo : 0, propria });

	const pelaRegra = maiuscula(transacao.validar_regras_cfop_xml_entrada) === 'S';
	const relacao = pelaRegra ? new Map() : await relacaoCfop(transacao, filial, [...new Set(nota.itens.map((i) => Number(i.cfop.slice(-3)) || 0).filter(Boolean))]);
	const ufs = { ufEmitente: nota.emitente.endereco.uf, ufEmpresa: maiuscula(empresa.estado) };
	const calcular = impostos.gruposCalculados(transacao);

	// Pedidos: os escolhidos na tela ou, na primeira conferência, os que o fornecedor citou no XML
	const aceita = pedidoNaNota.aceitaPedido({ ENT_SAI: transacao.ent_sai, INTEGRACAO: transacao.integracao });
	let pedidos = [];
	let dosPedidos = null;
	if (aceita && fornecedor) {
		pedidos = Array.isArray(corpo.pedidos) ? corpo.pedidos.map(num).filter(Boolean) : await pedidosCitados(nota, fornecedor.codigo, filial);
		if (pedidos.length) {
			dosPedidos = await pedidoNaNota.itensParaNota(Object.create(req, { query: { value: { pedidos: pedidos.join(','), filial, fornecedor: fornecedor.codigo, transacao: transacao.codigo } } }));
			avisos.push(...dosPedidos.avisos);
		}
	}
	const ligados = ligarPedidos(itens.map((i) => ({ produto: i.impedimento ? null : i.produto, unidade: i.unidade, quantidade: i.medida.quantidade })), dosPedidos ? dosPedidos.itens : []);

	const doPedido = new Map((dosPedidos ? dosPedidos.itens : []).map((p) => [`${p.pedido}:${p.item}`, p]));
	const comPedido = (l) => {
		const p = l.pedido && doPedido.get(`${l.pedido.codigo}:${l.pedido.item}`);
		return p ? { ...l, pedido: { ...l.pedido, unidade: p.unidade, fator_qtde: p.fator_qtde, unitario: p.unitario, disponivel: p.disponivel } } : l;
	};
	const errosNovos = await conferirNovos(itens);
	const movimenta = (tipo) => String(transacao.mov_estoque || '').charAt(tipo).toUpperCase() !== 'N';
	const saida = itens.map((i, n) => {
		const { xml: x, medida: m } = i;
		const cfop = pelaRegra ? { cfop: '', relacionado: true } : cfopDaEntrada(x.cfop, relacao, ufs);
		const produto = i.produto;
		const controla = produto ? produto.controla_lote && movimenta(produto.tipo) : !!i.novo && maiuscula(i.novo.contr_lote_serie) === 'S' && movimenta(num(i.novo.tipo));
		const lotes = controla && p.controle_lote !== 'S' ? m.lotes : [];
		const partes = repartirLotes(lotes, ligados[n]);
		const falta = i.novo ? (errosNovos[n].length ? 'produto_novo' : '') : !produto ? 'produto' : i.impedimento ? 'impedimento' : !i.unidade || errosNovos[n].length ? 'unidade' : '';
		const tributos = impostos.tributosDoItem(x, calcular);
		const valores = repartirValores(x, ligados[n], tributos);
		return {
			item: x.item, codigo: x.codigo, descricao: x.descricao, ncm: ncmFormatado(x.ncm), gtin: m.gtin, cfop_xml: x.cfop,
			unidade_xml: m.unidade, quantidade: m.quantidade, valor_unitario: m.unitario, total: x.total, desconto: x.desconto,
			situacao: i.situacao, origem: i.origem, falta, erros: errosNovos[n], impedimento: i.impedimento, candidatos: i.candidatos,
			produto: produto ? { ...produto, controla_lote: controla } : null, unidades: i.unidades, unidade: i.unidade, produto_novo: i.novo, sugestao: i.sugestao,
			controla_lote: controla, cfop: cfop.cfop,
			linhas: ligados[n].map((l, k) => ({ ...comPedido(l), ...valores[k], lotes: partes[k] })),
			avisos: [...avisosDoItem(i, { parametros: p, cfop, pelaRegra }),
				...(controla && !lotes.length ? ['O produto controla lote/série e o XML não traz o lote: distribua na nota.'] : []),
				...(lotes.length && Math.abs(lotes.reduce((s, l) => s + l.quantidade, 0) - m.quantidade) > 1e-6 ? ['A soma dos lotes do XML é diferente da quantidade do item: ajuste na nota.'] : [])],
		};
	});

	const t = nota.totais;
	const soma = casas(nota.itens.filter((i) => i.compoe_total).reduce((s, i) => s + i.total, 0), 2);
	if (Math.abs(soma - t.vProd) >= 0.01) avisos.push(`A soma dos produtos do XML (${reais(soma)}) é diferente do total informado nele (${reais(t.vProd)}).`);
	const nomes = { icms: 'ICMS', ipi: 'IPI', cofins: 'PIS e COFINS' };
	if (calcular.length) avisos.push(`A transação manda calcular pela regra fiscal: ${calcular.map((g) => nomes[g]).join(', ')}. O total pode ser diferente do da nota do fornecedor.`);

	return {
		nota: { chave: nota.chave, numero: nota.numero, serie: nota.serie, emissao: nota.emissao, natureza: nota.natureza, total: t.vNF, produtos: t.vProd, desconto: t.vDesc, emitente: nota.emitente.razao_social, documento: documentos.formatar(nota.emitente.documento) },
		confirmacoes, avisos,
		fornecedor: fornecedor && { codigo: fornecedor.codigo, nome: fornecedor.nome, estado: fornecedor.estado },
		fornecedor_xml: fornecedor ? null : dadosFornecedor(nota.emitente),
		cabecalho: {
			numero_nf: nota.numero, data_emissao: nota.emissao, chave_nfe: nota.chave, valor_frete: t.vFrete, valor_seguro: t.vSeg, valor_outras_despesas: t.vOutro,
			frete: p.frete_do_xml ? codigosFiscais.letraDoFrete(nota.transporte.modalidade) : null, observacoes: nota.observacoes,
		},
		parcelas: nota.parcelas, itens: saida, aceita_pedido: aceita, pedidos,
		pedido_cabecalho: dosPedidos ? dosPedidos.cabecalho : null, pedido_rateio: dosPedidos ? dosPedidos.rateio : null, perguntar_situacao: !!(dosPedidos && dosPedidos.perguntar_situacao),
		pendentes: saida.filter((i) => i.falta).length,
		// Listas do produto e da unidade cadastrados na própria conferência
		opcoes: {
			unidades: await unidadesDoCadastro(),
			tipos: Object.entries(TIPOS).filter(([t]) => String(transacao.tipos_prod || '').charAt(Number(t)).toUpperCase() !== 'N').map(([t, nome]) => ({ codigo: Number(t), nome })),
		},
	};
}

module.exports = {
	conferir, ErroXml, lerTransacao, relacaoCfop, notaComAChave, fornecedoresDoDocumento, parametros, classesFiscais,
	// puras (testes)
	conferirDestinatario, cfopDaEntrada, ligarPedidos, repartirLotes, repartirValores, impedimento, origemDaEntrada, dadosFornecedor, avisosDoItem,
};
