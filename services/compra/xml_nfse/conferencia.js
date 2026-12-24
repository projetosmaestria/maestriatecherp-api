const { PRI, PUB, consultar, num, texto, maiuscula } = require('../xml_nota/banco');
const Empresa = require('../../../models/parametro/empresa');
const documentos = require('../../../utils/documentos');
const filiais = require('../../../utils/filiais_usuario');
const pedidoNaNota = require('../pedido_na_nota');
const { lerTransacao, fornecedoresDoDocumento, conferirDestinatario, dadosFornecedor } = require('../xml_nota/conferencia');
const { lerNota, ErroXml } = require('./leitura');
const tributos = require('./tributos');

/*
 * Conferência da NFS-e antes de preencher a nota de entrada (POST /faturamentos/entrada/xml, que reconhece o tipo do
 * XML; só leitura): fornecedor, tomador, serviço do SAX, impostos e pedido de compra. A NFS-e tem um serviço só, e a tela
 * chama de novo a cada escolha. Ao salvar, a API lê o XML outra vez (gravacao.js).
 */

const { r2, reais } = tributos;
const COMPLEMENTO = 255; // mvto_servicos.COMPLEMENTO

/**
 * Nota já lançada com esta NFS-e: pela chave ou código de verificação, pelo número da NFS-e ou por uma nota de serviço
 * digitada com o mesmo número e a mesma emissão. Procura nas notas do prestador, que têm índice.
 * Na gravação, a leitura com trava vê a nota que outra pessoa acabou de lançar.
 * Devolve { nota, certa }: `certa` = é a mesma; senão, só o número coincide (aviso).
 */
async function notaLancada(nota, filial, fornecedores, transaction = null) {
	if (!fornecedores.length) return null;
	const linhas = await consultar(`SELECT CODIGO, NUMERO_NF, NUMERO_NFSE, COD_VERIFICACAO_NFSE, DATE_FORMAT(DATA_EMISSAO, '%Y-%m-%d') EMISSAO
		FROM ${PRI()}.cad_nf WHERE CODIGO_CLI_FOR IN (:fornecedores) AND CLI_FOR = 'F' AND FILIAL = :filial AND CANCELADA <> 'S'
		AND (NUMERO_NFSE = :numero OR (NUMERO_NF = :numero AND TOTAL_SERVICOS > 0)) ORDER BY CODIGO DESC LIMIT 50${transaction ? ' LOCK IN SHARE MODE' : ''}`,
	{ fornecedores: fornecedores.map((f) => f.codigo), filial, numero: nota.numero }, transaction);
	return qualLancada(nota, linhas);
}

/** Qual das notas do prestador com o mesmo número é esta NFS-e. Pura. */
function qualLancada(nota, linhas) {
	const identidade = maiuscula(nota.chave || nota.codigo_verificacao);
	const certa = linhas.find((l) => {
		const gravada = maiuscula(l.COD_VERIFICACAO_NFSE);
		if (identidade && gravada) return gravada === identidade;
		return l.EMISSAO === nota.emissao;
	});
	if (certa) return { nota: certa, certa: true };
	// Outra NFS-e identificada com o mesmo número (o prestador trocou de município, por exemplo) não é repetição
	const parecida = linhas.find((l) => !maiuscula(l.COD_VERIFICACAO_NFSE));
	return parecida ? { nota: parecida, certa: false } : null;
}

const SERVICO = 'c.CODIGO, TRIM(c.APLICACAO) DESCRICAO';
const paraTela = (s, origem) => (s ? { codigo: num(s.CODIGO), descricao: texto(s.DESCRICAO), origem } : null);

/** Serviço do SAX: o escolhido na tela; senão o último da nota deste fornecedor, o padrão da empresa ou o único com o item da lista. */
async function servicoSugerido(nota, { escolhido, fornecedores, empresa }) {
	if (escolhido) {
		const [s] = await consultar(`SELECT ${SERVICO} FROM ${PUB()}.cad_serv c WHERE c.CODIGO = :escolhido`, { escolhido });
		if (!s) throw new ErroXml(`Serviço ${escolhido} não encontrado.`, 404);
		return paraTela(s, 'escolhido');
	}
	if (fornecedores.length) {
		const [s] = await consultar(`SELECT ${SERVICO} FROM ${PRI()}.cad_nf n JOIN ${PRI()}.mvto_servicos m ON m.CHAVE_MVTO = n.CODIGO JOIN ${PUB()}.cad_serv c ON c.CODIGO = m.SERVICO
			WHERE n.CODIGO_CLI_FOR IN (:fornecedores) AND n.CLI_FOR = 'F' AND n.CANCELADA <> 'S' AND c.ATIVO <> 'N' ORDER BY n.CODIGO DESC, m.ITEM LIMIT 1`, { fornecedores: fornecedores.map((f) => f.codigo) });
		if (s) return paraTela(s, 'fornecedor');
	}
	// SELECT *: a coluna não existe em todos os bancos
	const [e] = await consultar(`SELECT * FROM ${PRI()}.empresas WHERE FILIAL = :empresa`, { empresa });
	const padrao = num(e && e.SERVICO_PADRAO_IMPORTACAO_XML);
	if (padrao) {
		const [s] = await consultar(`SELECT ${SERVICO} FROM ${PUB()}.cad_serv c WHERE c.CODIGO = :padrao AND c.ATIVO <> 'N'`, { padrao });
		if (s) return paraTela(s, 'empresa');
	}
	if (nota.servico.item) {
		const lista = await consultar(`SELECT ${SERVICO} FROM ${PUB()}.cad_serv c JOIN ${PUB()}.lista_servicos l ON l.CODIGO = c.CODIGO_LISTA_SERVICO
			WHERE l.CODIGO_SERVICO IN (:itens) AND c.ATIVO <> 'N' LIMIT 2`, { itens: [...new Set([nota.servico.item, nota.servico.item.replace(/^0/, '')])] });
		if (lista.length === 1) return paraTela(lista[0], 'lista');
	}
	return null;
}

/**
 * Liga a NFS-e aos serviços do pedido. Pura. Devolve { linhas: [{ item do pedido, quantidade, unitario }] | null, escolher }.
 * - os serviços em aberto somam o valor da nota: entram todos;
 * - um serviço só (ou o escolhido): a quantidade que dá o valor pelo preço do pedido, se couber no saldo; senão o saldo
 *   (ou 1), com o preço que dá o valor da nota.
 */
function ligarPedido(valor, servicosPedido, escolhido = null) {
	const abertos = servicosPedido.filter((s) => s.disponivel > 0);
	const mesmo = (s) => escolhido && s.pedido === num(escolhido.codigo) && s.item === num(escolhido.item);
	const achado = abertos.find(mesmo);
	if (!achado && abertos.length > 1 && r2(abertos.reduce((t, s) => t + r2(s.disponivel * s.unitario), 0)) === r2(valor)) {
		return { linhas: abertos.map((s) => ({ ...s, quantidade: s.disponivel })), escolher: false };
	}
	const s = achado || (abertos.length === 1 ? abertos[0] : null);
	if (!s) return { linhas: null, escolher: abertos.length > 0 };
	const fecha = (q, u) => q > 0 && r2(q) === Math.round(q * 1e6) / 1e6 && r2(r2(q) * u) === r2(valor);
	const pelaTabela = s.unitario > 0 ? valor / s.unitario : 0;
	if (pelaTabela <= s.disponivel + 1e-6 && fecha(pelaTabela, s.unitario)) return { linhas: [{ ...s, quantidade: r2(pelaTabela) }], escolher: false };
	for (const q of [s.disponivel, 1]) {
		if (q <= s.disponivel + 1e-6 && fecha(q, r2(valor / q))) return { linhas: [{ ...s, quantidade: r2(q), unitario: r2(valor / q) }], escolher: false };
	}
	return { linhas: null, escolher: true };
}

/** Desconto da nota repartido entre os serviços, sem perder centavo. Pura. */
function repartirDesconto(desconto, valores) {
	const total = valores.reduce((t, v) => t + v, 0);
	let resto = r2(desconto);
	return valores.map((v, i) => {
		const parte = i === valores.length - 1 ? resto : r2(total > 0 ? (desconto * v) / total : 0);
		resto = r2(resto - parte);
		return parte;
	});
}

/** Texto do serviço da nota: a descrição do XML, até o tamanho da coluna. Pura. */
const complemento = (descricao) => (descricao.length > COMPLEMENTO ? `${descricao.slice(0, COMPLEMENTO - 3).trimEnd()}...` : descricao);

async function municipio(ibge) {
	if (!/^\d{7}$/.test(ibge)) return '';
	const [m] = await consultar(`SELECT TRIM(NOME) NOME FROM ${PUB()}.municipios WHERE CODIGO_IBGE = :ibge LIMIT 1`, { ibge }).catch(() => []);
	return texto(m && m.NOME);
}

/** O que impede a transação de receber a NFS-e ('' = pode). Pura. */
function problemaDaTransacao(transacao) {
	if (maiuscula(transacao.ent_sai) !== 'E') return 'A transação não é de entrada.';
	if (maiuscula(transacao.cli_for) === 'C') return 'A transação é de cliente: a NFS-e de um prestador entra em transação de fornecedor.';
	if (maiuscula(transacao.servicos) !== 'S') return 'O XML é de uma nota de serviço (NFS-e), e a transação escolhida não aceita serviços: escolha outra transação.';
	return '';
}

/** Confere a NFS-e. corpo: { xml, filial, transacao, servico, pedidos: [códigos], pedido_item: { codigo, item } }. */
async function conferir(corpo, { req }) {
	const filial = num(corpo.filial);
	const nota = lerNota(corpo.xml);
	if (!filial || !num(corpo.transacao)) throw new ErroXml('Escolha a empresa e a transação antes de importar o XML.');
	const [empresa, transacao] = await Promise.all([Empresa.findOne({ where: { codigo: filial } }), lerTransacao(corpo.transacao, filial)]);
	if (!empresa || !(await filiais.liberada(req, filial))) throw new ErroXml('Empresa não encontrada.', 404);
	if (!transacao) throw new ErroXml('Transação não encontrada.', 404);
	const problema = problemaDaTransacao(transacao);
	if (problema) throw new ErroXml(problema);

	const encontrados = await fornecedoresDoDocumento(nota.emitente.documento);
	const lancada = await notaLancada(nota, filial, encontrados);
	if (lancada && lancada.certa) throw new ErroXml(mensagemLancada(lancada.nota), 409);
	const fornecedor = encontrados[0] || null;
	const avisos = [];
	const confirmacoes = [];
	if (nota.homologacao) avisos.push('O XML é de homologação (teste), sem valor fiscal.');
	if (lancada) avisos.push(`Já existe uma nota de serviço deste fornecedor com o número ${nota.numero}, de outra emissão (código ${lancada.nota.CODIGO}): confira se não é a mesma.`);
	const outroTomador = conferirDestinatario(nota, empresa.cnpj, texto(empresa.nome_reduz) || texto(empresa.razao_social));
	if (outroTomador) confirmacoes.push({ campo: 'destinatario', mensagem: outroTomador });
	if (fornecedor && !fornecedor.ativo) avisos.push(`O fornecedor ${fornecedor.codigo} - ${fornecedor.nome} está inativo no cadastro.`);
	if (encontrados.length > 1) avisos.push(`Há ${encontrados.length} fornecedores com este CNPJ/CPF: foi usado o ${fornecedor.codigo} - ${fornecedor.nome}.`);
	if (nota.valores.desconto_condicionado > 0) avisos.push(`O desconto condicionado de ${reais(nota.valores.desconto_condicionado)} não entra na nota: lance na baixa, se a condição for cumprida.`);
	const liquido = tributos.diferencaDoLiquido(nota);
	if (liquido) avisos.push(liquido);

	const doXml = await tributos.aceitos(nota, transacao);
	avisos.push(...doXml.avisos);

	// Pedido de compra: serviços em aberto dos pedidos escolhidos
	const aceita = pedidoNaNota.aceitaPedido({ ENT_SAI: transacao.ent_sai, INTEGRACAO: transacao.integracao });
	const pedidos = aceita && fornecedor && Array.isArray(corpo.pedidos) ? corpo.pedidos.map(num).filter(Boolean) : [];
	let dosPedidos = null;
	let ligacao = { linhas: null, escolher: false };
	if (pedidos.length) {
		dosPedidos = await pedidoNaNota.itensParaNota(Object.create(req, { query: { value: { pedidos: pedidos.join(','), filial, fornecedor: fornecedor.codigo, transacao: transacao.codigo } } }));
		avisos.push(...dosPedidos.avisos);
		ligacao = ligarPedido(nota.valores.servicos, dosPedidos.servicos, corpo.pedido_item);
		if (!dosPedidos.servicos.some((s) => s.disponivel > 0)) avisos.push('Os pedidos escolhidos não têm serviço em aberto: a nota entra sem ligação com eles.');
	}

	const servico = await servicoSugerido(nota, { escolhido: num(corpo.servico), fornecedores: encontrados, empresa: filial });
	const textoServico = complemento(nota.servico.descricao);
	const base = ligacao.linhas
		? ligacao.linhas.map((l) => ({ servico: l.servico, descricao: l.descricao, quantidade: l.quantidade, valor_unitario: l.unitario, pedido: { codigo: l.pedido, item: l.item, unitario: dosPedidos.servicos.find((s) => s.pedido === l.pedido && s.item === l.item).unitario, disponivel: l.disponivel } }))
		: servico ? [{ servico: servico.codigo, descricao: servico.descricao, quantidade: 1, valor_unitario: nota.valores.servicos }] : [];
	const descontos = repartirDesconto(nota.valores.desconto, base.map((l) => r2(l.quantidade * l.valor_unitario)));
	if (nota.valores.servicos > 99999999.99) throw new ErroXml('O valor do serviço passa do limite do MaestriaTech.');

	const cidade = fornecedor ? '' : await municipio(nota.emitente.endereco.codigo_ibge);
	return {
		tipo: 'nfse',
		nota: {
			numero: nota.numero, chave: nota.chave, codigo_verificacao: nota.codigo_verificacao, emissao: nota.emissao, competencia: nota.competencia, municipio: nota.municipio, emitente: nota.emitente.razao_social,
			documento: documentos.formatar(nota.emitente.documento), codigo_servico: nota.servico.codigo, item_lista: nota.servico.item, nbs: nota.servico.nbs, descricao: nota.servico.descricao, valores: nota.valores,
			impostos: { iss: nota.iss, inss: nota.inss, irrf: nota.irrf, ...nota.contribuicoes, ibscbs: nota.ibscbs && nota.ibscbs.valores },
		},
		confirmacoes, avisos,
		fornecedor: fornecedor && { codigo: fornecedor.codigo, nome: fornecedor.nome, estado: fornecedor.estado },
		fornecedor_xml: fornecedor ? null : { ...dadosFornecedor(nota.emitente), cidade },
		servico: ligacao.linhas ? null : servico,
		servicos: base.map((l, i) => ({ ...l, desconto: descontos[i], complemento: textoServico, tributos: doXml.tributos })),
		retencoes: tributos.retencoes(nota),
		aceita_pedido: aceita, pedidos, escolher_pedido_item: ligacao.escolher,
		pedido_servicos: dosPedidos ? dosPedidos.servicos.filter((s) => s.disponivel > 0) : [],
		pedido_cabecalho: dosPedidos ? dosPedidos.cabecalho : null, pedido_rateio: dosPedidos ? dosPedidos.rateio : null,
		falta: base.length ? '' : 'servico',
	};
}

const mensagemLancada = (l) => `Esta NFS-e já foi lançada nesta empresa: nota nº ${l.NUMERO_NF} (código ${l.CODIGO}).`;

module.exports = {
	conferir, notaLancada, mensagemLancada, problemaDaTransacao, ErroXml,
	// puras (testes)
	qualLancada, ligarPedido, repartirDesconto, complemento,
};
