const digitados = require('./digitados');
const ibscbsDigitado = require('./ibscbs_digitado');
const contexto = require('./contexto');
const { ErroCalculo } = contexto;
const { calcularProdutos } = require('./produtos');
const { calcularServicos } = require('./servicos');
const { calcularPermuta } = require('./permuta');
const { calcularTotais, calcularTotalNota } = require('./calculo/totais');
const valoresInformados = require('./valores_informados');
const filiais = require('../../../utils/filiais_usuario');
const transacaoVenda = require('./transacao_venda');
const helper = require('../../../utils/helper.util');

/*
 * Ponto único do cálculo de impostos (etapa 5): valida a entrada, monta o cabeçalho fiscal, calcula produtos, serviços
 * e permuta conforme a entrada, junta os totais (calcularTotalNota) e os avisos. Só leitura no banco: não grava nada.
 * Usado pelo POST /fiscal/impostos (contrato em docs/fiscal/07_endpoint.md) e pelo adaptador do formato antigo
 * (pedido_antigo.js, rota /pedido/imposto).
 *
 * Decisões ligadas aqui:
 * - Etapa 4, decisão 1: na devolução com a nota de origem, frete, seguro e outras proporcionais à quantidade devolvida
 *   quando a transação tem SOMAR_FRETE_DEVOLUCAO = 'S' (transacoes, por transação/empresa); a entrada pode forçar com
 *   `devolucao.despesas_da_origem`. Valor do cabeçalho informado continua prevalecendo (rateio).
 * - Etapa 4, decisão 7: quantidade acima do saldo a devolver só gera aviso no cálculo (produtos.js); quem bloqueia é a
 *   gravação (etapa 6).
 * - Visibilidade por empresa: com `req`, a empresa precisa estar entre as filiais liberadas ao usuário
 *   (utils/filiais_usuario.js); senão 404 "Empresa não encontrada", como a leitura de registro de empresa não liberada.
 * - Etapa 6 (decisões 4 e 5 de docs/fiscal/08_etapa6_proposta.md): operação com cliente sem `transacao` usa a transação
 *   do parâmetro da empresa (empresa_parametros.transacao_venda, transacao_venda.js); com o parâmetro vazio, calcula
 *   como venda sem código (CFOP vazio, como o Delphi) e avisa — o orçamento em aberto pode ficar sem transação. Com
 *   fornecedor, a transação continua obrigatória.
 */

const LIMITE_ITENS = 500;

const informado = (v) => v !== undefined && v !== null && v !== '';

/** Aviso do cálculo feito sem transação (orçamento em aberto sem transação e sem o parâmetro da empresa). */
const AVISO_SEM_TRANSACAO = 'Sem transação: cálculo como venda sem CFOP, e as regras que dependem da transação não valem. Escolha a transação ou preencha a transação padrão em Empresas > Parâmetros da empresa > Vendas';

/** Número da entrada: número ou texto ("12.5" ou "1.234,56"); NaN quando não for número. */
function lerNumero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	if (typeof v === 'boolean' || v === null || v === undefined) return NaN;
	const t = String(v).trim();
	if (!t) return NaN;
	const normalizado = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
	return /^-?\d+(\.\d+)?$/.test(normalizado) ? Number(normalizado) : NaN;
}

/** Primeiro campo informado do objeto (aceita snake_case e camelCase). */
function campo(obj, ...nomes) {
	if (!obj) return undefined;
	for (const n of nomes) if (informado(obj[n])) return obj[n];
	return undefined;
}

/**
 * Código (PK) da entrada: número, ou hash nas instalações com COD_HASHED (as telas recebem os códigos codificados da API),
 * decodificado pelo mesmo helper da gravação (/pedidos_venda). O que não decodifica fica como veio (a validação acusa).
 */
function chave(v) {
	if (!informado(v) || typeof v === 'number') return v;
	if (/^\d+$/.test(String(v).trim())) return Number(v);
	const d = helper.verificarDecodificarPk(v);
	return Number(d) > 0 ? Number(d) : v;
}

/**
 * Entrada com os códigos de empresa, cliente/fornecedor, produtos, serviços e itens de troca decodificados (pura, salvo
 * a leitura de COD_HASHED; não altera o objeto recebido).
 */
function decodificarCodigos(entrada) {
	if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) return entrada;
	const r = { ...entrada };
	for (const k of ['empresa_id', 'cliente_id', 'fornecedor_id']) if (informado(r[k])) r[k] = chave(r[k]);
	const itens = (lista, nomes) => (Array.isArray(lista) ? lista.map((it) => {
		if (!it || typeof it !== 'object') return it;
		const c = { ...it };
		for (const n of nomes) if (informado(c[n])) c[n] = chave(c[n]);
		return c;
	}) : lista);
	r.produtos = itens(r.produtos, ['produto', 'produto_id', 'produtoId']);
	r.servicos = itens(r.servicos, ['servico', 'servico_id', 'servicoId']);
	if (r.permuta && typeof r.permuta === 'object' && !Array.isArray(r.permuta)) {
		r.permuta = { ...r.permuta, itens: itens(r.permuta.itens, ['produto', 'produto_id', 'produtoId']) };
	}
	for (const k of ['produtos', 'servicos', 'permuta']) if (r[k] === undefined && !(k in entrada)) delete r[k];
	return r;
}

const sn = (v) => {
	if (v === true || v === 'S' || v === 's' || v === 1 || v === '1') return true;
	if (v === false || v === 'N' || v === 'n' || v === 0 || v === '0') return false;
	return undefined;
};

/**
 * Confere os valores numéricos de uma lista de itens e devolve os problemas (pura).
 * @param {object[]} lista itens da entrada
 * @param {string} rotulo "Produto", "Serviço" ou "Item de troca"
 * @param {string} chave campo do código (`produto` ou `servico`)
 */
function validarItens(lista, rotulo, chave) {
	const problemas = [];
	if (lista === undefined || lista === null) return problemas;
	if (!Array.isArray(lista)) return [`${rotulo}s: informe uma lista`];
	if (lista.length > LIMITE_ITENS) problemas.push(`${rotulo}s: no máximo ${LIMITE_ITENS} itens por cálculo`);
	const sequencias = new Set();
	lista.forEach((it, i) => {
		const n = `${rotulo} ${i + 1}`;
		if (!it || typeof it !== 'object') { problemas.push(`${n}: item inválido`); return; }
		const codigo = lerNumero(campo(it, chave, `${chave}_id`, `${chave}Id`));
		if (!(codigo > 0) || !Number.isInteger(codigo)) problemas.push(`${n}: informe o código do ${chave === 'servico' ? 'serviço' : 'produto'}`);
		const temOrigem = chave === 'produto' && !!(campo(it, 'origem') || campo(it, 'nota_origem', 'notaOrigem'));
		const qtd = campo(it, 'quantidade');
		if (informado(qtd)) {
			const q = lerNumero(qtd);
			if (Number.isNaN(q) || q < 0) problemas.push(`${n}: quantidade inválida (${qtd})`);
		} else if (!temOrigem) problemas.push(`${n}: informe a quantidade`);
		const unit = campo(it, 'valor_unitario', 'valorUnitario');
		if (informado(unit)) {
			const u = lerNumero(unit);
			if (Number.isNaN(u) || u < 0) problemas.push(`${n}: valor unitário inválido (${unit})`);
		} else if (!temOrigem && !informado(campo(it, 'valor_produtos', 'valorProdutos', 'valor'))) problemas.push(`${n}: informe o valor unitário`);
		for (const [nome, rot] of [['desconto', 'desconto'], ['frete', 'frete'], ['seguro', 'seguro'], ['outras', 'outras despesas'], ['outras_despesas', 'outras despesas'], ['valor_produtos', 'valor dos produtos'], ['percentual_servico', 'percentual de serviço']]) {
			if (!informado(it[nome])) continue;
			const v = lerNumero(it[nome]);
			if (Number.isNaN(v) || v < 0) problemas.push(`${n}: ${rot} inválido (${it[nome]})`);
		}
		// Impostos digitados do item (só produtos): mesmo formato da nota (digitados.colunasDigitadas)
		if (chave === 'produto' && it.tributos !== undefined && it.tributos !== null) {
			if (typeof it.tributos !== 'object') problemas.push(`${n}: tributos inválido (informe um objeto)`);
			else problemas.push(...(it.tributos.grupos ? digitados.gruposDigitados(it.tributos, n) : digitados.colunasDigitadas(it.tributos, n)).erros);
		}
		if (chave === 'produto') problemas.push(...ibscbsDigitado.ler(it.ibscbs, n).erros);
		if (chave === 'servico') problemas.push(...digitados.servicoDigitado(it.tributos, n).erros);
		if (informado(it.sequencia)) {
			const s = String(it.sequencia);
			if (sequencias.has(s)) problemas.push(`${n}: sequência ${s} repetida`);
			sequencias.add(s);
		}
	});
	return problemas;
}

/** Confere os valores do cabeçalho (desconto, frete...) e devolve os problemas (pura). */
function validarValores(obj, rotulo, nomes) {
	const problemas = [];
	if (!obj) return problemas;
	if (typeof obj !== 'object') return [`${rotulo}: informe um objeto`];
	for (const nome of nomes) {
		if (!informado(obj[nome])) continue;
		const v = lerNumero(obj[nome]);
		if (Number.isNaN(v) || v < 0) problemas.push(`${rotulo}: ${nome} inválido (${obj[nome]})`);
	}
	return problemas;
}

/**
 * Validação da entrada que não depende do banco (pura): itens, valores, opções. Os problemas do cabeçalho (empresa,
 * parceiro, transação, presença, frete) vêm de contexto.carregarCabecalho e são juntados numa lista só.
 */
function validarEntrada(entrada) {
	const problemas = [];
	if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) return ['Envie o corpo da requisição em JSON'];
	const produtos = entrada.produtos;
	const servicos = entrada.servicos;
	const permuta = entrada.permuta;
	problemas.push(...validarItens(produtos, 'Produto', 'produto'));
	problemas.push(...validarItens(servicos, 'Serviço', 'servico'));
	const vazio = (l) => !Array.isArray(l) || l.length === 0;
	if (vazio(produtos) && vazio(servicos) && !(permuta && !vazio(permuta.itens))) problemas.push('Informe ao menos um produto ou serviço');
	problemas.push(...validarValores(entrada.cabecalho, 'Cabeçalho', ['desconto', 'frete', 'seguro', 'outras', 'valor_desoneracao', 'desconto_servicos', 'deducoes_iss']));
	if (entrada.cabecalho && entrada.cabecalho.importacao) {
		problemas.push(...validarValores(entrada.cabecalho.importacao, 'Importação', ['aduaneiras', 'iof', 'siscomex', 'afrmm']));
	}
	if (informado(entrada.consumidor_final) && !['S', 'N'].includes(String(entrada.consumidor_final).toUpperCase())) {
		problemas.push('Consumidor final inválido (use S ou N)');
	}
	if (informado(entrada.data_emissao) && Number.isNaN(Date.parse(entrada.data_emissao))) problemas.push(`Data de emissão inválida (${entrada.data_emissao})`);
	if (informado(entrada.tributos) && sn(entrada.tributos) === undefined) problemas.push('Tributos inválido (use S ou N)');
	const serv = entrada.servico || {};
	if (informado(serv.responsavel_retencao_iss) && !['P', 'T'].includes(String(serv.responsavel_retencao_iss).toUpperCase().charAt(0))) {
		problemas.push('Responsável pela retenção do ISS inválido (use P = prestador ou T = tomador)');
	}
	const valoresServico = serv.valores;
	if (informado(valoresServico) && (typeof valoresServico !== 'object' || Array.isArray(valoresServico))) problemas.push('Retenções do serviço inválidas (informe um objeto)');
	else problemas.push(...validarValores(valoresServico, 'Serviço', ['inss', 'irrf']));
	if (permuta) {
		if (typeof permuta !== 'object') problemas.push('Permuta: informe um objeto');
		else {
			const t = lerNumero(permuta.transacao);
			if (!(t > 0)) problemas.push('Permuta: informe a transação de permuta');
			if (vazio(permuta.itens)) problemas.push('Permuta: informe os itens de troca');
			problemas.push(...validarItens(permuta.itens, 'Item de troca', 'produto'));
			problemas.push(...validarValores(permuta.cabecalho, 'Permuta', ['frete', 'seguro', 'outras']));
			if (!vazio(servicos)) problemas.push('Permuta: o cálculo com troca é só de produtos (retire os serviços)');
		}
	}
	return problemas;
}

/** Item de produto da entrada → formato de calcularProdutos (camelCase; só as chaves informadas). */
function itemProduto(it) {
	const r = {
		produto: Number(lerNumero(campo(it, 'produto', 'produto_id', 'produtoId'))),
	};
	const copiar = (destino, ...origens) => {
		const v = campo(it, ...origens);
		if (v !== undefined) r[destino] = typeof v === 'object' ? v : lerNumero(v);
	};
	copiar('quantidade', 'quantidade');
	copiar('valorUnitario', 'valor_unitario', 'valorUnitario');
	copiar('valorProdutos', 'valor_produtos', 'valorProdutos');
	copiar('desconto', 'desconto');
	copiar('frete', 'frete');
	copiar('seguro', 'seguro');
	copiar('outras', 'outras', 'outras_despesas');
	copiar('padronizado', 'padronizado');
	copiar('fatorTributavel', 'fator_tributavel', 'fatorTributavel');
	copiar('tecInformada', 'tec_informada', 'tecInformada');
	const ipiDev = sn(campo(it, 'ipi_devolvido', 'ipiDevolvido'));
	if (ipiDev !== undefined) r.ipiDevolvido = ipiDev;
	const origem = campo(it, 'origem');
	if (origem && typeof origem === 'object') r.origem = origem;
	const desp = campo(it, 'despesas_importacao', 'despesasImportacao');
	if (desp && typeof desp === 'object') r.despesasImportacao = desp;
	return r;
}

/** Item de serviço da entrada → formato de calcularServicos. */
function itemServico(it) {
	const r = { servico: Number(lerNumero(campo(it, 'servico', 'servico_id', 'servicoId'))) };
	const copiar = (destino, ...origens) => {
		const v = campo(it, ...origens);
		if (v !== undefined) r[destino] = typeof v === 'string' && destino === 'status' ? v : lerNumero(v);
	};
	copiar('quantidade', 'quantidade');
	copiar('valorUnitario', 'valor_unitario', 'valorUnitario');
	copiar('valor', 'valor');
	copiar('desconto', 'desconto');
	copiar('status', 'status');
	copiar('percentualServico', 'percentual_servico', 'percentualServico');
	copiar('nbs', 'nbs');
	const { digitados: tributos } = digitados.servicoDigitado(it.tributos);
	if (tributos) r.tributosDigitados = tributos;
	return r;
}

/** Confere o IBS/CBS digitado nas tabelas; os problemas saem todos juntos (422). */
async function completarIbsCbs(lista, transaction) {
	const problemas = await ibscbsDigitado.completar(lista.filter((l) => l.digitado), { transaction });
	if (problemas.length) throw new ErroCalculo('Não foi possível calcular os impostos', 422, problemas);
}

/** Cabeçalho de valores (desconto, frete, seguro, outras...) da entrada: só os informados, em número. */
function valoresCabecalho(cab = {}) {
	const r = {};
	const mapa = { desconto: 'desconto', frete: 'frete', seguro: 'seguro', outras: 'outras', valor_desoneracao: 'valorDesoneracao' };
	for (const [de, para] of Object.entries(mapa)) if (informado(cab[de])) r[para] = lerNumero(cab[de]);
	if (cab.importacao && typeof cab.importacao === 'object') {
		r.importacao = {};
		for (const k of ['aduaneiras', 'iof', 'siscomex', 'afrmm']) if (informado(cab.importacao[k])) r.importacao[k] = lerNumero(cab.importacao[k]);
	}
	return r;
}

/** Itens com a sequência informada (eco) ao lado do número do item. */
function comSequencia(resultado, lista) {
	if (!resultado) return resultado;
	return {
		...resultado,
		itens: resultado.itens.map((r, i) => ({
			sequencia: informado(lista[i] && lista[i].sequencia) ? lista[i].sequencia : i + 1,
			...r,
		})),
	};
}

/**
 * Opções da devolução com a nota de origem (pura). Decisão 1 da etapa 4: frete, seguro e outras proporcionais à
 * quantidade devolvida quando a transação tem SOMAR_FRETE_DEVOLUCAO = 'S'; `despesas_da_origem` na entrada prevalece.
 */
function opcoesDevolucao(dev, ctx) {
	const d = dev || {};
	const despesasDaOrigem = sn(campo(d, 'despesas_da_origem', 'despesasDaOrigem'));
	return {
		notaOrigem: Number(lerNumero(campo(d, 'nota_origem', 'notaOrigem'))) || 0,
		ignorarNota: Number(lerNumero(campo(d, 'ignorar_nota', 'ignorarNota'))) || 0,
		despesasDaOrigem: despesasDaOrigem !== undefined ? despesasDaOrigem : !!(ctx && ctx.transacao && ctx.transacao.somarFreteDevolucao),
	};
}

/** Resumo do cabeçalho fiscal para a resposta (sem os dados internos da empresa). */
function resumoCabecalho(ctx) {
	if (!ctx) return null;
	const { transacao } = ctx;
	return {
		empresaId: ctx.empresaId,
		transacao: { id: transacao.id, codigo: transacao.codigo, tipo: transacao.tipo, entSai: transacao.entSai, calculaTributos: transacao.calculaTributos },
		tipoParceiro: ctx.tipoParceiro,
		parceiroId: ctx.parceiroId,
		invertida: ctx.invertida,
		origem: ctx.origem,
		destino: ctx.destino,
		consumidorFinal: ctx.consumidorFinal,
		presenca: ctx.presenca,
		frete: ctx.frete,
		presencialSemFrete: ctx.presencialSemFrete,
		ufDestinoEfetiva: ctx.ufDestinoEfetiva,
		interestadual: ctx.interestadual,
		importacao: ctx.importacao,
		exportacao: ctx.exportacao,
	};
}

/**
 * Calcula os impostos de uma operação.
 * @param {object} entrada corpo do POST /fiscal/impostos (docs/fiscal/07_endpoint.md)
 * @param {object} [opcoes]
 * @param {object} [opcoes.transaction] transação do Sequelize (só leitura)
 * @param {object} [opcoes.req] requisição (filiais liberadas ao usuário); sem ela, não confere
 * @param {object} [opcoes.transacaoPadrao] transação usada sem `entrada.transacao` e sem o parâmetro da empresa
 * @param {boolean} [opcoes.incluirRegras] cada item traz `regras` (as regras aplicadas inteiras: a gravação do pedido
 *   grava justificativas e indicadores da regra em pro_orca/ser_orca); o endpoint não manda
 * @param {Map} [opcoes.regras] / [opcoes.regrasServicos] regras já buscadas (testes e conferência)
 * @param {Map} [opcoes.regrasInformadas] índice do produto na entrada → regras digitadas (formato de regrasDaOrigem;
 *   usado pela gravação da nota, nota.js). Pelo corpo, só `produtos[].tributos` no formato de digitados.colunasDigitadas
 * @param {Map} [opcoes.valoresInformados] índice do produto → valores exatos do XML da nota de entrada, que substituem os
 *   do cálculo (valores_informados.js). Pelo corpo, `produtos[].tributos.valores` (só mostra: a gravação relê o XML)
 * @param {object} [opcoes.parametros] / [opcoes.parametrosServicos] parâmetros já conhecidos (testes)
 * @returns {Promise<{ cabecalho, produtos, servicos, permuta, total, avisos }>}
 * @throws {ErroCalculo} 422 com a lista dos problemas; 404 para empresa não liberada ao usuário
 */
async function calcular(entradaRecebida, opcoes = {}) {
	const { transaction = null, req = null } = opcoes;
	// COD_HASHED: códigos codificados viram os do banco antes de validar (como a gravação do pedido)
	const entrada = decodificarCodigos(entradaRecebida);
	const problemas = validarEntrada(entrada);
	if (problemas[0] === 'Envie o corpo da requisição em JSON') throw new ErroCalculo('Não foi possível calcular os impostos', 422, problemas);

	// Visibilidade por empresa: empresa não liberada = não encontrada (antes de qualquer outra mensagem sobre ela)
	const empresaId = Number(lerNumero(entrada.empresa_id));
	if (req && empresaId > 0 && !(await filiais.liberada(req, empresaId))) {
		throw new ErroCalculo('Empresa não encontrada', 404, [`Empresa ${empresaId} não encontrada ou não liberada para você em Colaboradores > Liberação de filial`]);
	}

	// Transação: a informada; com cliente e sem ela, a do parâmetro da empresa; sem parâmetro, venda sem código + aviso
	let codigoTransacao = entrada.transacao;
	let transacaoPadrao = opcoes.transacaoPadrao || null;
	let semTransacao = false;
	const comCliente = informado(entrada.cliente_id) || informado(entrada.cliente_cpfcnpj);
	if (!(lerNumero(entrada.transacao) > 0) && comCliente && empresaId > 0) {
		const doParametro = await transacaoVenda.codigoDoParametro(empresaId, { transaction });
		if (doParametro) codigoTransacao = doParametro;
		else if (!transacaoPadrao) {
			// O formato antigo (/pedido/imposto) já manda a venda sem código, sem o aviso (os consumidores antigos nunca mandam a transação)
			transacaoPadrao = contexto.TRANSACAO_VENDA_SEM_CODIGO;
			semTransacao = true;
		}
	}

	let ctx = null;
	try {
		ctx = await contexto.carregarCabecalho({
			...entrada,
			transacao: codigoTransacao,
			empresa_id: empresaId,
			presenca: informado(entrada.presenca) ? lerNumero(entrada.presenca) : undefined,
			frete: informado(entrada.frete) ? lerNumero(entrada.frete) : undefined,
		}, { transaction, transacaoPadrao });
	} catch (e) {
		if (!(e instanceof ErroCalculo)) throw e;
		problemas.unshift(...e.detalhes);
	}
	if (ctx && ctx.transacao.tipo === 'P') problemas.push('Use a transação de venda; a de permuta vai em permuta.transacao');
	if (problemas.length) throw new ErroCalculo('Não foi possível calcular os impostos', 422, problemas);

	const avisos = [];
	const avisar = (lista, prefixo = '') => { for (const a of lista || []) { const m = prefixo + a; if (!avisos.includes(m)) avisos.push(m); } };
	if (semTransacao) avisar([AVISO_SEM_TRANSACAO]);
	if (ctx.transacao.impostosDigitados) avisar([`A transação ${ctx.transacao.codigo} é de impostos digitados (TRANSF_IMPOSTOS): o cálculo é só uma sugestão`]);

	const opc = entrada.opcoes || {};
	const data = informado(entrada.data_emissao) ? entrada.data_emissao : null;
	const comuns = {
		transaction,
		data,
		incluirRegras: !!opcoes.incluirRegras,
		...(opcoes.parametros ? { parametros: opcoes.parametros } : {}),
		...(opcoes.regras instanceof Map ? { regras: opcoes.regras } : {}),
		somarOutrasDespesasBaseIcms: sn(opc.somar_outras_despesas_base_icms) === true,
		somarIpiBaseIcmsDevolucao: sn(opc.somar_ipi_base_icms_devolucao) === true,
		...(sn(opc.reter_desoneracao) !== undefined ? { reterDesoneracao: sn(opc.reter_desoneracao) } : {}),
		// Ponto 16 do fiscal: sem a opção, aduaneiras, Siscomex e AFRMM entram na base do ICMS (IOF fora); N = nenhuma
		...(Array.isArray(opc.despesas_importacao_na_base_icms)
			? { despesasImportacaoNaBaseIcms: opc.despesas_importacao_na_base_icms }
			: (sn(opc.despesas_importacao_na_base_icms) !== undefined ? { despesasImportacaoNaBaseIcms: sn(opc.despesas_importacao_na_base_icms) } : {})),
	};

	const devolucao = opcoesDevolucao(entrada.devolucao, ctx);

	const listaProdutos = Array.isArray(entrada.produtos) ? entrada.produtos : [];
	const listaServicos = Array.isArray(entrada.servicos) ? entrada.servicos : [];
	const cab = entrada.cabecalho || {};
	// Caixa "Tributos" do pedido (cad_orca.TRIBUTOS): N = como a transação que não calcula tributos, em produtos e
	// serviços (ponto 14 do fiscal: ICMS, IPI, PIS/COFINS, ISS e retenções zerados; IBS/CBS pela regra)
	const semTributos = sn(entrada.tributos) === false;

	// Produtos (com ou sem permuta)
	let produtos = null;
	let permuta = null;
	if (entrada.permuta) {
		const p = entrada.permuta;
		const itensTroca = Array.isArray(p.itens) ? p.itens : [];
		const r = await calcularPermuta(ctx, { venda: listaProdutos.map(itemProduto), entrada: itensTroca.map(itemProduto) }, {
			...comuns,
			devolucao,
			...(semTributos ? { tributosVenda: false } : {}),
			transacaoPermuta: Number(lerNumero(p.transacao)),
			cabecalhoVenda: valoresCabecalho(cab),
			cabecalhoEntrada: valoresCabecalho(p.cabecalho || {}),
			...(sn(p.total_entrada_como_desconto) !== undefined ? { totalEntradaComoDesconto: sn(p.total_entrada_como_desconto) } : {}),
			inss: informado(p.inss) ? lerNumero(p.inss) : 0,
			irrf: informado(p.irrf) ? lerNumero(p.irrf) : 0,
		});
		avisar(r.avisos);
		produtos = comSequencia(r.venda, listaProdutos);
		if (r.entrada) {
			permuta = {
				...r.permuta,
				entrada: { cabecalho: resumoCabecalho(r.entrada.cabecalho), ...comSequencia({ itens: r.entrada.itens, totais: r.entrada.totais }, itensTroca) },
			};
		}
	} else if (listaProdutos.length) {
		// Impostos digitados por item: os da nota gravada (opção interna da gravação, nota.js) ou `produtos[].tributos` do
		// corpo (a tela mostra o cálculo antes de gravar; a permissão é conferida na gravação)
		const informadas = opcoes.regrasInformadas instanceof Map ? opcoes.regrasInformadas : null;
		const itens = listaProdutos.map((it, i) => {
			const r = itemProduto(it);
			if (informadas && informadas.has(i)) r.regrasInformadas = informadas.get(i);
			else if (it && it.tributos && it.tributos.grupos) r.gruposDigitados = digitados.gruposDigitados(it.tributos).grupos;
			else if (it && it.tributos && typeof it.tributos === 'object') {
				const { colunas } = digitados.colunasDigitadas(it.tributos);
				// `calcular`: impostos que continuam pela regra (nota de entrada pelo XML, conforme a transação)
				if (colunas) r.regrasInformadas = { ...digitados.regrasDigitadas(colunas), buscar: digitados.gruposPelaRegra(it.tributos.calcular) };
			}
			const { digitado } = ibscbsDigitado.ler(it && it.ibscbs);
			if (digitado) r.ibscbsDigitado = digitado;
			return r;
		});
		await completarIbsCbs(itens.map((r, i) => ({ digitado: r.ibscbsDigitado, rotulo: `Produto ${i + 1}` })), transaction);
		const r = await calcularProdutos(ctx, itens, {
			...comuns, devolucao, cabecalho: valoresCabecalho(cab), ...(semTributos ? { tributos: false } : {}),
		});
		const exatos = opcoes.valoresInformados instanceof Map ? opcoes.valoresInformados
			: new Map(listaProdutos.map((it, i) => [i, it && it.tributos && it.tributos.valores]).filter(([, v]) => v && typeof v === 'object'));
		if (exatos.size) {
			// O IBS/CBS digitado vale no lugar do IBS/CBS do documento
			const valores = (i) => (itens[i].ibscbsDigitado ? { ...exatos.get(i), ibscbs: undefined } : exatos.get(i));
			r.itens = r.itens.map((it, i) => (exatos.has(i) ? valoresInformados.aplicarNoItem(it, valores(i)) : it));
			const desonerado = [...exatos.values()].some((v) => v.icms && v.icms.desonerado > 0);
			r.totais = calcularTotais(r.itens, { reterDesoneracao: desonerado || comuns.reterDesoneracao !== false });
		}
		avisar(r.avisos);
		produtos = comSequencia(r, listaProdutos);
	}

	// Serviços
	let servicos = null;
	if (listaServicos.length) {
		const s = entrada.servico || {};
		const subtrair = s.subtrair && typeof s.subtrair === 'object'
			? Object.fromEntries(['iss', 'inss', 'irrf', 'csll'].filter((k) => sn(s.subtrair[k]) !== undefined).map((k) => [k, sn(s.subtrair[k])]))
			: undefined;
		const valores = Object.fromEntries(['inss', 'irrf'].filter((k) => s.valores && informado(s.valores[k])).map((k) => [k, lerNumero(s.valores[k])]));
		const itens = listaServicos.map(itemServico);
		await completarIbsCbs(itens.map((it, i) => ({ digitado: it.tributosDigitados && it.tributosDigitados.ibscbs, rotulo: `Serviço ${i + 1}` })), transaction);
		const r = await calcularServicos(ctx, itens, {
			transaction,
			data,
			incluirRegras: !!opcoes.incluirRegras,
			...(opcoes.parametrosServicos ? { parametros: opcoes.parametrosServicos } : {}),
			...(opcoes.regrasServicos instanceof Map ? { regras: opcoes.regrasServicos } : {}),
			...(opcoes.percentuais instanceof Map ? { percentuais: opcoes.percentuais } : {}),
			cabecalho: {
				...(informado(cab.desconto_servicos) ? { desconto: lerNumero(cab.desconto_servicos) } : {}),
				...(informado(cab.deducoes_iss) ? { deducoesIss: lerNumero(cab.deducoes_iss) } : {}),
			},
			municipioIncidenciaIss: Number(lerNumero(s.municipio_incidencia_iss)) || 0,
			...(informado(s.responsavel_retencao_iss) ? { responsavelRetencaoIss: String(s.responsavel_retencao_iss).toUpperCase().charAt(0) } : {}),
			...(subtrair ? { subtrair } : {}),
			...(Object.keys(valores).length ? { valores } : {}),
			...(semTributos || sn(s.tributos) === false ? { tributos: false } : {}),
			itemListaServico: Number(lerNumero(s.item_lista_servico)) || 0,
			nbs: Number(lerNumero(s.nbs)) || 0,
			cnae: Number(lerNumero(s.cnae)) || 0,
		});
		avisar(r.avisos);
		servicos = comSequencia(r, listaServicos);
	}

	const total = calcularTotalNota({ produtos: produtos && produtos.totais, servicos: servicos && servicos.totais });
	return { cabecalho: resumoCabecalho(ctx), produtos, servicos, permuta, total, avisos };
}

module.exports = { calcular, decodificarCodigos, AVISO_SEM_TRANSACAO, opcoesDevolucao, validarEntrada, validarItens, lerNumero, itemProduto, itemServico, valoresCabecalho, resumoCabecalho, LIMITE_ITENS, ErroCalculo };
