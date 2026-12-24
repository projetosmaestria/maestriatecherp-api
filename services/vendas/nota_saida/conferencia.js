const db_principal = require('../../../databases/sq_principal');
const b = require('../../financeiro/baixa/banco');
const helper = require('../../../utils/helper.util');
const filiais = require('../../../utils/filiais_usuario');
const unidadesEstoque = require('../../estoque/unidades');
const lotesEstoque = require('../../estoque/lotes');
const balanco = require('../../estoque/balanco');
const precos = require('../../precos');
const precoVenda = require('../../precos/venda');
const tributacaoNota = require('../../fiscal/tributacao/nota');
const { servicoDigitado } = require('../../fiscal/tributacao/digitados');
const transacaoVenda = require('../../fiscal/tributacao/transacao_venda');
const devolucao = require('../../fiscal/tributacao/devolucao');
const calcDevolucao = require('../../fiscal/tributacao/calculo/devolucao');
const composicaoDespesa = require('../composicao_despesa');
const dados = require('./dados');
const regras = require('./regras');
const regrasNotaDebito = require('../nota_debito_antecipacao/regras');
const { gruposDigitados } = require('../../fiscal/tributacao/digitados');
const ibscbsDigitado = require('../../fiscal/tributacao/ibscbs_digitado');
const rastreabilidade = require('../../financeiro/rastreabilidade_nfe');
const dadosVeiculo = require('../../financeiro/dados_veiculo_nfe');

/*
 * Conferência da nota de saída manual antes de gravar (e na prévia): decisão 7 da etapa 2 do faturamento de saída.
 * Lê o que precisa, junta TODOS os problemas (422 com a lista completa) e as permissões que o corpo pede (403 com a
 * primeira que falta). Só leitura no banco.
 *
 * Devolve { c (contexto pronto para gravar), erros: [], faltando: [{ codigo, nome, acao }], avisos: [] } ou lança
 * ErroNotaSaida 404 (empresa ou nota de origem/referenciada não liberada ao usuário).
 */

const { num, inteiro, texto, sn, arred, PERMISSOES } = regras;

class ErroNotaSaida extends Error {
	constructor(status, mensagem, erros = [], extra = {}) {
		super(mensagem);
		this.status = status;
		this.erros = erros;
		this.extra = extra;
	}
}

const MODELOS = { 55: 'NF-e', 99: 'NFS-e', '01': 'não fiscal' };

/**
 * Item com tributos digitados não segue a regra fiscal: nem o CFOP nem o CST vêm dela. Confere o que a regra garantiria
 * (pura, devolve a lista de problemas): CFOP preenchido e, na empresa do Simples Nacional (REGIME_TRIBUT S ou SE; vazio
 * vale S, como o cálculo de impostos), o CSOSN de 3 dígitos com a origem (ex.: 0102) e não um CST do regime normal
 * (ex.: 090), que a SEFAZ só recusa na transmissão.
 */
function conferirTributosDigitados({ rotulo, cst, cfop, regime }) {
	const erros = [];
	if (!tributacaoNota.cfopComPonto(cfop)) erros.push(`${rotulo}: informe o CFOP (com os tributos digitados o item não usa o CFOP da regra fiscal).`);
	const reg = texto(regime).toUpperCase() || 'S';
	const digitos = texto(cst).replace(/\D/g, '');
	if ((reg === 'S' || reg === 'SE') && digitos.length === 3) {
		erros.push(`${rotulo}: o CST ${digitos} é do regime normal e a empresa é do Simples Nacional; informe o CSOSN de 3 dígitos (ex.: 102, 101, 500, 900).`);
	}
	return erros;
}

/** Movimenta estoque? (ENT_SAI e MOV_ESTOQUE da transação pelo tipo do produto, como nota_nucleo.gravarItem) */
function movimenta(tr, produto) {
	if (!tr || !produto) return false;
	if (texto(tr.ENT_SAI).toUpperCase() !== 'S') return false;
	return String(tr.MOV_ESTOQUE || '').split('')[num(produto.TIPO)] !== 'N';
}

async function pode(permissao, req, liberadas = null) {
	if (liberadas && liberadas.has(permissao.codigo)) return true;
	if (await helper.verificarPermissao(permissao.codigo, req && req.userId)) return true;
	return !!(permissao.alternativa && await helper.verificarPermissao(permissao.alternativa, req && req.userId));
}

/**
 * Perfil de quem grava pela nota de saída (padrão: a tela "Nota de saída"). O SAX PDV (services/vendas/pdv) usa o
 * mesmo serviço com outro perfil (decisão 1 da migração da Venda rápida, 19/12/2026): aceita a série de NFC-e (65),
 * troca as permissões 031.xx pelas da Venda rápida (020.xx; null = a Venda rápida não pede), aceita as liberações
 * feitas na hora por um supervisor (`liberadas`: Set de códigos) e a data da venda feita sem conexão (`dataEmissaoLivre`).
 *   { modelos, permissoes: { chave: {codigo,nome} | null }, liberadas: Set, dataEmissaoLivre, entidade, rotuloModelos }
 */
function permissoesDoPerfil(perfil) {
	if (!perfil || !perfil.permissoes) return PERMISSOES;
	return { ...PERMISSOES, ...perfil.permissoes };
}

/**
 * @param {object} n corpo normalizado (regras.normalizar)
 * @param {object} opcoes { req, transaction, hoje, notaDebito, perfil }. notaDebito: a nota de débito de pagamento antecipado
 *   (services/vendas/nota_debito_antecipacao/emissao.js), que só sai pela tela das antecipações: sem estoque,
 *   financeiro, crédito, comissão, bloqueio de venda e conferências de preço e custo (a nota vale o que foi recebido).
 */
async function conferir(n, { req, transaction = null, hoje, notaDebito: pelaAntecipacao = false, perfil = null }) {
	const erros = [];
	const avisos = [];
	const pedir = new Map(); // codigo → { ...permissao, acao }
	const exigir = (perm, acao) => { if (perm && !pedir.has(perm.codigo)) pedir.set(perm.codigo, { ...perm, acao }); };
	// Permissões e modelos do perfil (a nota de saída manual ou o SAX PDV)
	const PERMISSOES = permissoesDoPerfil(perfil);
	const liberadas = (perfil && perfil.liberadas) || null;
	const podeAqui = async (perm) => !perm || pode(perm, req, liberadas);
	const modelos = (perfil && perfil.modelos) || MODELOS;

	// Empresa (visibilidade por filial: não liberada = não encontrada)
	if (!n.filial) erros.push('Escolha a empresa.');
	else if (req && !(await filiais.liberada(req, n.filial))) throw new ErroNotaSaida(404, 'Empresa não encontrada.', [`Empresa ${n.filial} não encontrada ou não liberada para você em Colaboradores > Liberação de filial.`]);
	const empresa = n.filial ? await dados.empresa(n.filial, transaction) : null;
	if (n.filial && !empresa) erros.push(`A empresa ${n.filial} não existe.`);
	const par = await dados.parametros(transaction);

	// Transação
	const tr = n.transacao && n.filial ? await dados.transacao(n.filial, n.transacao, transaction) : null;
	if (!n.transacao) erros.push('Escolha a transação.');
	else if (n.filial && !tr) erros.push(`A transação ${n.transacao} não existe na empresa ${n.filial}.`);
	const tipo = texto(tr && tr.TIPO).toUpperCase();
	const devolucaoNota = tipo === 'D';
	const complementar = tipo === 'L';
	// Nota de débito de pagamento antecipado (Reforma Tributária, chamado 52508)
	const transacaoNotaDebito = !!tr && regrasNotaDebito.ehTransacaoNotaDebito(tr);
	const notaDebito = pelaAntecipacao && transacaoNotaDebito;
	if (transacaoNotaDebito && !pelaAntecipacao) {
		erros.push(`A transação ${tr.CODIGO} - ${texto(tr.NOME)} é de nota de débito de pagamento antecipado: emita a nota pela tela Vendas > Notas de débito de antecipações.`);
	}
	if (notaDebito && texto(tr.TRIBUT).toUpperCase() === 'N') {
		erros.push(`A transação ${tr.CODIGO} - ${texto(tr.NOME)} está sem "Calcular tributos" (Cadastros > Transações > Tributos): ligue-o para a nota de débito levar o IBS/CBS.`);
	}
	if (pelaAntecipacao && tr && !transacaoNotaDebito) {
		erros.push(`A transação ${tr.CODIGO} - ${texto(tr.NOME)} não está marcada como "Nota de débito de pagamento antecipado" (Cadastros > Transações > Configuração).`);
	}
	if (tr) {
		erros.push(...regras.conferirTransacao(tr, { notaDebito }));
		// SAX PDV: a transação é a da estação (configurada com a 020.11), como a do terminal de caixa na Venda rápida do
		// desktop, que não confere as transações liberadas ao operador
		const liberadas = (notaDebito || (perfil && perfil.transacaoDaEstacao)) ? null : await transacaoVenda.liberadasAoVendedor(req, n.filial, { transaction });
		if (liberadas && !liberadas.includes(num(tr.CODIGO))) {
			erros.push(`A transação ${tr.CODIGO} - ${texto(tr.NOME)} não está liberada para você nesta empresa (Cadastros > Colaboradores > Transações liberadas).`);
		}
	}

	// Série (modelo e empresa)
	const serie = n.serie ? await dados.serie(n.serie, transaction) : null;
	if (!n.serie) erros.push('Escolha a série da nota.');
	else if (!serie) erros.push(`Série ${n.serie} não encontrada.`);
	else {
		if (num(serie.FILIAL) && num(serie.FILIAL) !== n.filial) erros.push(`A série ${texto(serie.NOME)} é de outra empresa.`);
		if (!modelos[texto(serie.MODELO)]) {
			erros.push(`A série ${texto(serie.NOME)} é do modelo ${texto(serie.MODELO)}: ${(perfil && perfil.rotuloModelos) || 'a nota de saída manual faz NF-e (55), NFS-e (99) e não fiscal (01)'}.`);
		}
	}

	// Destinatário (cliente ou fornecedor, conforme a transação)
	if (!['C', 'F'].includes(n.cliFor)) erros.push('Destinatário inválido: escolha um cliente ou um fornecedor.');
	const dest = n.codigoCliFor ? await dados.destinatario(n.cliFor, n.codigoCliFor, transaction) : null;
	const rotuloDest = n.cliFor === 'F' ? 'fornecedor' : 'cliente';
	if (!n.codigoCliFor) erros.push(`Escolha o ${rotuloDest}.`);
	else if (!dest) erros.push(`O ${rotuloDest} ${n.codigoCliFor} não existe.`);
	else if (!dest.ativo) erros.push(`O ${rotuloDest} ${dest.codigo} - ${dest.nome} está inativo.`);
	if (tr && texto(tr.CLI_FOR).toUpperCase() && texto(tr.CLI_FOR).toUpperCase() !== n.cliFor) {
		erros.push(`A transação ${tr.CODIGO} - ${texto(tr.NOME)} é para ${texto(tr.CLI_FOR).toUpperCase() === 'F' ? 'fornecedor' : 'cliente'}: troque o destinatário ou a transação.`);
	}
	if (tr && dest && dest.tipo === 'C') {
		const tp = texto(tr.TIPO_PESSOA).toUpperCase();
		if ((tp === 'FISICA' || tp === 'JURIDICA') && dest.fisJur && dest.fisJur !== tp[0]) {
			erros.push(`A transação ${tr.CODIGO} - ${texto(tr.NOME)} é só para pessoa ${tp === 'FISICA' ? 'física' : 'jurídica'}.`);
		}
	}
	const exportacao = !!dest && dest.estado === 'EX';

	// Data de emissão diferente de hoje: 031.07
	const dataEmissao = n.dataEmissao || hoje.data;
	if (n.dataEmissao && n.dataEmissao !== hoje.data && !(perfil && perfil.dataEmissaoLivre)) exigir(PERMISSOES.dataEmissao, 'alterar a data de emissão da nota');

	// Itens
	if (tr && !n.produtos.length && !n.servicos.length) erros.push('Inclua pelo menos um produto ou serviço.');
	if (tr && n.produtos.length && !sn(tr.PRODUTOS)) erros.push(`A transação ${tr.CODIGO} - ${texto(tr.NOME)} não aceita produtos.`);
	if (tr && n.servicos.length && !sn(tr.SERVICOS)) erros.push(`A transação ${tr.CODIGO} - ${texto(tr.NOME)} não aceita serviços.`);
	const cadProd = await dados.produtos(n.produtos.map((p) => p.produto), transaction);
	const cadServ = await dados.servicos(n.servicos.map((s) => s.servico), transaction);
	const produtos = [];
	for (const doCorpo of n.produtos) {
		// Cortesia, garantia e repasse direto: valor, estoque e comissão pela transação (regras.regraSituacao)
		const p = regras.aplicarSituacao(tr, doCorpo, 'P');
		const rot = `Item ${p.numero}`;
		if (!regras.SITUACOES[p.situacao]) erros.push(`${rot}: situação inválida (${p.situacao}); use A (aprovado), C (cortesia), G (garantia) ou D (repasse direto).`);
		if (!p.produto) { erros.push(`${rot}: escolha o produto.`); continue; }
		const cad = cadProd.get(p.produto);
		const rotulo = cad ? `${rot} (produto ${p.produto} - ${texto(cad.DESCRICAO)})` : `${rot} (produto ${p.produto})`;
		if (!cad) { erros.push(`${rot}: o produto ${p.produto} não existe.`); continue; }
		if (texto(cad.ATIVO).toUpperCase() === 'N') erros.push(`${rotulo}: o produto está inativo.`);
		if (complementar) { if (p.quantidade < 0) erros.push(`${rotulo}: quantidade inválida.`); } else if (!(p.quantidade > 0)) erros.push(`${rotulo}: a quantidade deve ser maior que zero.`);
		if (p.unitario < 0) erros.push(`${rotulo}: preço unitário inválido.`);
		if (p.desconto < 0) erros.push(`${rotulo}: desconto inválido.`);
		const bruto = arred(p.quantidade * p.unitario, 2);
		if (p.desconto > bruto + 0.004) erros.push(`${rotulo}: o desconto é maior que o valor do item.`);
		erros.push(...regras.conferirCreditoPresumido(rotulo, p.creditoPresumido));
		if (p.custo !== null) {
			if (p.custo < 0) erros.push(`${rotulo}: custo inválido.`);
			exigir(PERMISSOES.custo, 'alterar o custo dos produtos da nota');
		}
		if (p.tributos && !complementar && !notaDebito && !sn(tr && tr.TRANSF_IMPOSTOS)) exigir(PERMISSOES.tributos, 'alterar os tributos dos itens da nota');
		// Nota de débito: sem ICMS e PIS/COFINS, sempre (o que vier da tela é ignorado); IBS/CBS pela regra fiscal
		const tributos = notaDebito ? regrasNotaDebito.tributosNotaDebito({ origem: cad.ORIGEM, regime: empresa && empresa.REGIME_TRIBUT }) : p.tributos;
		const porGrupo = tributos && tributos.grupos ? gruposDigitados(tributos, rot) : { grupos: null, erros: [] };
		erros.push(...porGrupo.erros);
		if (porGrupo.grupos && porGrupo.grupos.icms) erros.push(...conferirTributosDigitados({ rotulo, cst: `0${porGrupo.grupos.icms.tratamento}`, cfop: 'regra', regime: empresa && empresa.REGIME_TRIBUT }));
		const digitado = tributos && !tributos.grupos ? tributacaoNota.colunasDigitadas(tributos, rot) : { colunas: null, erros: [] };
		erros.push(...digitado.erros);
		if (digitado.colunas) erros.push(...conferirTributosDigitados({ rotulo, cst: digitado.colunas.CST, cfop: p.cfop, regime: empresa && empresa.REGIME_TRIBUT }));
		// IBS/CBS digitado: no lugar da regra só dele (o CST e a classificação são conferidos nas tabelas pelo cálculo)
		const ibscbs = notaDebito ? { digitado: null, erros: [] } : ibscbsDigitado.ler(p.ibscbs, rot);
		erros.push(...ibscbs.erros);
		if (ibscbs.digitado) {
			if (!sn(tr && tr.TRANSF_IMPOSTOS)) exigir(PERMISSOES.tributos, 'alterar o IBS/CBS dos itens da nota');
			if (tr && texto(tr.TRIBUT).toUpperCase() === 'N') erros.push(`${rotulo}: a transação ${tr.CODIGO} - ${texto(tr.NOME)} não calcula tributos; retire o IBS/CBS digitado.`);
		}
		// Rastreabilidade digitada (lote, quantidade, fabricação e validade): vale no lugar da que sairia dos lotes do item
		const rastro = rastreabilidade.lerDigitado(notaDebito ? null : p.rastreabilidade, { quantidade: p.quantidade, rotulo, ligado: sn(par.INFORMAR_RASTREABILIDADE_VENDAS) });
		erros.push(...rastro.erros);
		avisos.push(...rastro.avisos);
		// Dados do veículo novo (grupo veicProd da NF-e): um por item
		const veiculo = dadosVeiculo.lerDigitado(notaDebito ? null : p.dadosVeiculo, { quantidade: p.quantidade, rotulo });
		erros.push(...veiculo.erros);
		avisos.push(...veiculo.avisos);
		if (complementar && !digitado.colunas && !(bruto > 0)) erros.push(`${rotulo}: na complementar, informe o valor ou os impostos a complementar.`);
		produtos.push({
			...p, cad, rotulo, bruto, movimenta: !complementar && !notaDebito && p.regraSituacao.estoque && movimenta(tr, cad), tributosDigitados: digitado.colunas, tributosGrupos: porGrupo.grupos ? tributos : null,
			ibscbs: ibscbs.digitado ? p.ibscbs : null, ibscbsDigitado: ibscbs.digitado, rastro: rastro.linha, veiculo: veiculo.linha,
			cfop: tributacaoNota.cfopComPonto(p.cfop),
		});
	}
	erros.push(...dadosVeiculo.chassisRepetidos(produtos));
	const servicos = [];
	for (const doCorpo of n.servicos) {
		const s = regras.aplicarSituacao(tr, doCorpo, 'S');
		const rot = `Serviço ${s.numero}`;
		if (!regras.SITUACOES[s.situacao]) erros.push(`${rot}: situação inválida (${s.situacao}); use A (aprovado), C (cortesia), G (garantia) ou D (repasse direto).`);
		if (!s.servico) { erros.push(`${rot}: escolha o serviço.`); continue; }
		const cad = cadServ.get(s.servico);
		if (!cad) { erros.push(`${rot}: o serviço ${s.servico} não existe.`); continue; }
		if (!(s.quantidade > 0)) erros.push(`${rot}: a quantidade deve ser maior que zero.`);
		if (s.unitario < 0) erros.push(`${rot}: preço unitário inválido.`);
		const bruto = arred(s.quantidade * s.unitario, 2);
		if (s.desconto < 0 || s.desconto > bruto + 0.004) erros.push(`${rot}: desconto inválido.`);
		if (s.custo !== null) {
			if (s.custo < 0) erros.push(`${rot}: custo inválido.`);
			exigir(PERMISSOES.custo, 'alterar o custo dos serviços da nota');
		}
		if (s.cfop && !/^[567]\d{3}$/.test(regras.cfopDigitos(s.cfop))) erros.push(`${rot}: CFOP inválido (${s.cfop}); na saída, use 4 dígitos começando com 5, 6 ou 7.`);
		// Impostos digitados: ISS e/ou PIS/COFINS (o que não vier segue a regra fiscal), com a mesma permissão dos produtos
		const digitado = servicoDigitado(s.tributos, rot);
		erros.push(...digitado.erros);
		if (digitado.digitados) {
			if (!sn(tr && tr.TRANSF_IMPOSTOS)) exigir(PERMISSOES.tributos, 'alterar os tributos dos serviços da nota');
			if (tr && texto(tr.TRIBUT).toUpperCase() === 'N') erros.push(`${rot}: a transação ${tr.CODIGO} - ${texto(tr.NOME)} não calcula tributos; retire os tributos digitados.`);
		}
		servicos.push({ ...s, cad, bruto, rotulo: rot, cfop: tributacaoNota.cfopComPonto(s.cfop), tributosDigitados: digitado.digitados });
	}
	if (texto(empresa && empresa.VER_REPETIDO).toUpperCase() === 'S') {
		const vistos = new Set();
		for (const p of produtos) {
			if (vistos.has(p.produto)) erros.push(`O produto ${p.produto} foi incluído mais de uma vez; a empresa não permite produto repetido na nota.`);
			vistos.add(p.produto);
		}
	}

	// Desconto geral rateado pelo bruto (decisão 10)
	if (n.descontoGeral < 0) erros.push('Desconto geral inválido.');
	const extra = regras.ratearDesconto(n.descontoGeral, [...produtos.map((p) => p.bruto), ...servicos.map((s) => s.bruto)]);
	produtos.forEach((p, i) => { p.desconto = arred(p.desconto + extra[i]); });
	servicos.forEach((s, i) => { s.desconto = arred(s.desconto + extra[produtos.length + i]); });
	if ([...produtos, ...servicos].some((i) => i.desconto > i.bruto + 0.004)) erros.push('O desconto geral é maior que o valor dos itens.');

	// Unidade de cada produto (a informada ou a padrão de saída) e a quantidade fracionável
	const casasQtde = unidadesEstoque.casasQuantidade({ transacao: tr, empresa });
	if (produtos.length) {
		const unidades = await unidadesEstoque.doProdutos(db_principal, produtos.map((p) => p.produto), { uso: 'saida', transaction });
		for (const p of produtos) {
			const lista = unidades.get(p.produto) || [];
			const u = p.unidadeId ? lista.find((x) => x.id === p.unidadeId)
				: p.unidade ? lista.find((x) => String(x.sigla).toUpperCase() === p.unidade.toUpperCase()) : lista[0];
			if (u) {
				p.unid = { id: u.id, item: u.item, fatorQtde: num(u.fator_qtde) || 1, fatorVal: num(u.fator_val) || 1, sigla: u.sigla };
				// Nota de débito: quantidade proporcional ao valor recebido (fração da quantidade do pedido)
				const problema = p.quantidade > 0 && !notaDebito && unidadesEstoque.conferirQuantidade({ quantidade: p.quantidade, unidade: u, casas: casasQtde, rotulo: `${p.rotulo}: a quantidade` });
				if (problema) erros.push(problema);
			} else if (lista.length) erros.push(`${p.rotulo}: a unidade escolhida não é uma unidade do produto.`);
			else p.unid = { item: 0, fatorQtde: 1, fatorVal: 1, sigla: p.unidade || 'UN' };
		}
	}

	// Setor de estoque (o do item, senão o da nota, senão o da transação), balanço/corretor e lotes
	const setorNota = n.setor || num(tr && tr.SETOR);
	for (const p of produtos) p.setor = p.setor || setorNota;
	if (produtos.some((p) => p.movimenta && !p.setor)) erros.push('Informe o setor de estoque: a transação movimenta o estoque dos produtos.');
	const momento = `${dataEmissao} ${hoje.hora}`;
	erros.push(...await balanco.conferirItens(produtos.filter((p) => p.movimenta && p.setor).map((p) => ({ produto: p.produto, setor: p.setor, rotulo: p.rotulo })), { momento, transaction }));
	const controlados = produtos.filter((p) => p.movimenta && sn(p.cad.CONTR_LOTE_SERIE));
	if (controlados.length) {
		const tipoControle = texto(par.CONTR_LOTE_SERIE || 'L').toUpperCase();
		for (const p of controlados) erros.push(...lotesEstoque.conferirDistribuicao({ quantidade: p.quantidade, lotes: p.lotes, tipo: tipoControle, rotulo: p.rotulo }));
	}
	for (const p of produtos) {
		if (!Array.isArray(p.lotes) || !p.lotes.length || controlados.includes(p)) continue;
		if (sn(p.cad.CONTR_LOTE_SERIE)) p.lotes = undefined;
		else erros.push(`${p.rotulo}: o produto não controla lote/série; retire os lotes do item.`);
	}
	if (produtos.length && !notaDebito && precos.bloqueio.transacaoConfere(tr ? { tipo: tr.TIPO } : null)) {
		erros.push(...await precos.bloqueio.conferir(produtos.map((p) => p.produto), { transaction }));
	}

	// Valor zero (Empresas > Parâmetros da empresa "Faturar itens com valor zero")
	if (!complementar && !notaDebito && empresa && texto(empresa.FATURAR_ITENS_VALOR_ZERO).toUpperCase() === 'N') {
		for (const p of produtos) if (!(p.bruto - p.desconto > 0)) erros.push(`${p.rotulo}: a empresa não fatura itens com valor zero.`);
	}
	// Custo médio zero (Empresas > Parâmetros da empresa "Permitir custo zerado"; NF.pas l. 29925)
	if (!complementar && !devolucaoNota && !notaDebito) {
		const zerados = produtos.filter((p) => (p.custo !== null ? p.custo : num(p.cad.CUSTO_MEDIO)) <= 0);
		if (zerados.length) {
			const lista = zerados.map((p) => `${p.produto} - ${texto(p.cad.DESCRICAO)}`).join('; ');
			if (empresa && texto(empresa.CUSTO_ZERADO).toUpperCase() === 'N') erros.push(`Produtos com custo médio zero (a empresa não permite): ${lista}.`);
			else avisos.push(`Produtos com custo médio zero: ${lista}.`);
		}
	}
	// O item sem cobrança pela situação (ex.: cortesia) não passa pelas conferências de preço: o valor zero é o da transação
	const cobrados = produtos.filter((p) => p.regraSituacao.cobra);
	// Venda abaixo do custo médio (Parâmetros do sistema PERMITIR_VENDA_ABAIXO_CUSTO; libera 031.22; NF.pas l. 45594)
	if (!complementar && !devolucaoNota && !notaDebito && texto(par.PERMITIR_VENDA_ABAIXO_CUSTO).toUpperCase() !== 'S') {
		const abaixo = cobrados.filter((p) => {
			const custo = p.custo !== null ? p.custo / ((p.unid && p.unid.fatorQtde) || 1) : num(p.cad.CUSTO_MEDIO);
			return custo > 0 && (p.bruto - p.desconto) < arred(custo * p.quantidade * ((p.unid && p.unid.fatorQtde) || 1)) - 0.004;
		});
		if (abaixo.length && !(await podeAqui(PERMISSOES.abaixoCusto))) {
			const perm = PERMISSOES.abaixoCusto;
			for (const p of abaixo) erros.push(`${p.rotulo}: o valor está abaixo do custo médio do produto (libera a permissão ${perm.codigo} - ${perm.nome}).`);
		}
	}

	// Preço mínimo pela tabela (mesmo cálculo de preço do orçamento e do pedido; libera 031.06)
	const tabela = n.tabela || num(dest && dest.tabela);
	if (n.tabela && dest && n.tabela !== num(dest.tabela)) exigir(PERMISSOES.tabela, 'trocar a tabela de preços');
	if (tipo === 'V' && !notaDebito && tabela && produtos.length && dest && dest.tipo === 'C') {
		const ctx = await precoVenda.carregar({
			filial: n.filial, cliente: dest.codigo, forma: n.forma, tabela,
			produtos: produtos.map((p) => ({ produto: p.produto, tabela: p.tabela || tabela, itemUnid: p.unid && p.unid.item, fatorVal: p.unid && p.unid.fatorVal })),
		}, { transaction });
		const abaixo = [];
		for (const p of cobrados) {
			const r = ctx.produto({ produto: p.produto, tabela: p.tabela || tabela, itemUnid: p.unid && p.unid.item, fatorVal: p.unid && p.unid.fatorVal });
			p.precoTabela = num(r && r.preco_tabela);
			const liquido = p.quantidade > 0 ? (p.bruto - p.desconto) / p.quantidade : 0;
			if (r && !r.sem_preco && num(r.minimo_unitario) > 0 && liquido < num(r.minimo_unitario) - 0.005) abaixo.push({ p, minimo: num(r.minimo_unitario) });
		}
		if (abaixo.length && !(await podeAqui(PERMISSOES.precoMinimo))) {
			const perm = PERMISSOES.precoMinimo;
			for (const { p, minimo } of abaixo) erros.push(`${p.rotulo}: o preço está abaixo do mínimo (R$ ${minimo.toFixed(2).replace('.', ',')}; libera a permissão ${perm.codigo} - ${perm.nome}).`);
		}
	}

	// Nota de origem (devolução) e referenciadas: notas do SAX, de empresa liberada (senão, não encontradas)
	const lidas = await dados.notas([n.notaDevolvida, ...n.referenciadas, ...produtos.map((p) => p.origem && p.origem.nota)], transaction);
	const notaVisivel = async (codigo, papel) => {
		const nota = lidas.get(codigo);
		if (!nota || (req && !(await filiais.liberada(req, num(nota.FILIAL))))) {
			throw new ErroNotaSaida(404, 'Nota não encontrada.', [`A nota ${papel} ${codigo} não foi encontrada ou é de uma empresa não liberada para você.`]);
		}
		return nota;
	};
	let origem = null;
	if (devolucaoNota) {
		if (!n.notaDevolvida) erros.push('Na devolução, informe a nota de origem (a nota que está sendo devolvida).');
		else {
			origem = await notaVisivel(n.notaDevolvida, 'de origem');
			if (texto(origem.CANCELADA).toUpperCase() === 'S') erros.push(`A nota de origem ${texto(origem.SERIE_NOME)}-${origem.NUMERO_NF} está cancelada.`);
			if (num(origem.FILIAL) !== n.filial) erros.push(`A nota de origem ${texto(origem.SERIE_NOME)}-${origem.NUMERO_NF} é de outra empresa.`);
			if (texto(origem.CLI_FOR).toUpperCase() !== n.cliFor || num(origem.CODIGO_CLI_FOR) !== n.codigoCliFor) {
				erros.push(`A nota de origem ${texto(origem.SERIE_NOME)}-${origem.NUMERO_NF} é de outro ${rotuloDest}.`);
			}
			if (texto(origem.ENT_SAI).toUpperCase() === 'S') erros.push(`A nota de origem ${texto(origem.SERIE_NOME)}-${origem.NUMERO_NF} é de saída: a devolução de saída devolve uma nota de entrada.`);
			// Saldo que ainda pode ser devolvido de cada item (as outras devoluções da mesma origem já descontadas)
			// Quantidade 0 na leitura: o consumo entre itens da mesma nota é somado aqui, na unidade base
			const r = await devolucao.carregarOrigens({ empresaId: n.filial }, produtos.map((p) => ({
				produto: p.produto, quantidade: 0,
				origem: { nota: n.notaDevolvida, item: p.origem && p.origem.nota === n.notaDevolvida ? p.origem.item : 0 },
			})), { transaction, notaOrigem: n.notaDevolvida });
			const usado = new Map();
			produtos.forEach((p, i) => {
				const o = r[i] && r[i].origem;
				if (!o) { erros.push(`${p.rotulo}: o produto não está na nota de origem.`); return; }
				const fator = (p.unid && p.unid.fatorQtde) || 1;
				const base = p.quantidade * fator;
				const saldoBase = calcDevolucao.saldo(o).saldo * (o.fatorQtde || 1) - (usado.get(o.movimentoId) || 0);
				if (base > saldoBase + 1e-6) {
					erros.push(`${p.rotulo}: a quantidade passa do saldo que ainda pode ser devolvido da nota de origem (${arred(Math.max(0, saldoBase) / fator, 4)}).`);
				}
				usado.set(o.movimentoId, (usado.get(o.movimentoId) || 0) + base);
				p.itemOrigem = o.item;
			});
		}
	} else if (n.notaDevolvida) erros.push('A nota de origem só vale na devolução: use as notas referenciadas.');
	if (complementar && !n.referenciadas.length) erros.push('Na complementar, informe a nota referenciada (a nota que está sendo complementada).');
	if (tr && sn(tr.REFERENCIAR) && !devolucaoNota && !n.referenciadas.length) erros.push(`A transação ${tr.CODIGO} - ${texto(tr.NOME)} exige nota referenciada.`);
	const referenciadas = [];
	for (const codigo of n.referenciadas) {
		const r = await notaVisivel(codigo, 'referenciada');
		if (texto(r.CANCELADA).toUpperCase() === 'S') erros.push(`A nota referenciada ${texto(r.SERIE_NOME)}-${r.NUMERO_NF} está cancelada.`);
		referenciadas.push(r);
	}
	for (const p of produtos) {
		if (p.origem && p.origem.nota && p.origem.nota !== n.notaDevolvida && !n.referenciadas.includes(p.origem.nota)) {
			await notaVisivel(p.origem.nota, 'referenciada');
			erros.push(`${p.rotulo}: a nota ${p.origem.nota} do item precisa estar entre as notas referenciadas.`);
		}
	}

	// Transporte, volumes e exportação
	erros.push(...regras.conferirTransporte(n, { transportadorObrigatorio: tipo === 'V' && sn(par.TRANSPORTADOR_VENDA_OBRIGATORIO) }));
	if (n.transportadora) {
		const t = await dados.destinatario('F', n.transportadora, transaction);
		if (!t) erros.push(`A transportadora ${n.transportadora} não existe.`);
		else if (!t.ativo) erros.push(`A transportadora ${t.codigo} - ${t.nome} está inativa.`);
	}
	erros.push(...regras.conferirExportacao(n, { exportacao }));
	if (n.moeda) {
		if (!sn(par.UTILIZA_MULTIPLAS_MOEDAS)) erros.push('A moeda só vale com "Utiliza múltiplas moedas" ligado em Parâmetros do sistema.');
		else {
			const m = await dados.moeda(n.moeda.id, transaction);
			if (!m) erros.push(`A moeda ${n.moeda.id} não existe.`);
			if (!(n.moeda.indice > 0)) erros.push('Informe o índice (cotação) da moeda.');
		}
	}

	// Outras despesas (digitadas ou pela composição), repartidas pelo líquido dos produtos
	let outrasDespesas = null;
	if (regras.informado(n.outrasDespesas) || (Array.isArray(n.composicaoDespesas) && n.composicaoDespesas.length)) {
		const r = await composicaoDespesa.paraNota({ valor_outras_despesas: n.outrasDespesas, composicao_despesas: n.composicaoDespesas }, produtos.map((p) => arred(p.bruto - p.desconto, 7)));
		erros.push(...r.erros);
		outrasDespesas = r.dados;
	}

	// Cadastros obrigatórios da empresa (centro de custo, projeto, atividade)
	const geraFinanceiro = !notaDebito && sn(tr && tr.GERA_FINANCEIRO);
	if (empresa && sn(empresa.CENTRO_CUSTO_OBRIGATORIO) && !n.depart) erros.push('Informe o centro de custo (obrigatório nesta empresa).');
	if (geraFinanceiro && empresa && sn(empresa.PROJETO_OBRIGATORIO) && !n.projeto) erros.push('Informe o projeto (obrigatório nesta empresa).');
	if (geraFinanceiro && empresa && sn(empresa.ATIVIDADE_OBRIGATORIA) && !n.atividade) erros.push('Informe a atividade do projeto (obrigatória nesta empresa).');
	if (n.atividade && !n.projeto) erros.push('Escolha o projeto da atividade.');
	// Centro de custo e plano informados precisam existir (revisão do banco de 18/12/2026: havia códigos órfãos em cad_nf)
	if (n.depart) {
		const [cc] = await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c`, { c: n.depart }, transaction);
		if (!cc) erros.push(`O centro de custo ${n.depart} não existe.`);
	}

	// Financeiro: plano, forma de pagamento, responsável financeiro, adicional e parcelas
	const plano = n.plano || num(tr && tr.CENTRO_CUSTO);
	if (geraFinanceiro && !plano) erros.push('Informe o plano financeiro dos títulos (a transação não tem um padrão).');
	if (!geraFinanceiro && n.plano) {
		const pl = await dados.plano(n.plano, transaction);
		if (!pl) erros.push(`O plano financeiro ${n.plano} não existe.`);
	}
	if (geraFinanceiro && plano) {
		const pl = await dados.plano(plano, transaction);
		if (!pl) erros.push(`O plano financeiro ${plano} não existe.`);
		else if (texto(pl.ATIVO).toUpperCase() === 'N') erros.push(`O plano financeiro ${plano} - ${texto(pl.NOME)} está inativo.`);
	}
	const receber = geraFinanceiro && n.cliFor === 'C';
	const formaPadrao = num(dest && dest.forma);
	const forma = receber ? (n.formaInformada ? n.forma : formaPadrao) : n.forma;
	let formaReg = null;
	if (receber) {
		if (n.formaInformada && formaPadrao && n.forma !== formaPadrao) exigir(PERMISSOES.forma, 'trocar a forma de pagamento do cliente');
		// No PDV as parcelas vêm do pagamento (perfil.parcelas): a forma do cliente só serve para o "A prazo"
		if (!forma) {
			if (!(perfil && perfil.parcelas)) exigir(PERMISSOES.formaPersonalizada, 'usar forma de pagamento personalizada (parcelas digitadas)');
		} else {
			formaReg = await dados.forma(forma, transaction);
			if (!formaReg) erros.push(`A forma de pagamento ${forma} não existe.`);
			else if (texto(formaReg.ATIVO).toUpperCase() === 'N') erros.push(`A forma de pagamento ${forma} - ${texto(formaReg.DESCRICAO)} está inativa.`);
		}
		if (!forma && !(n.parcelas && n.parcelas.length) && !(perfil && perfil.parcelas)) erros.push('Sem forma de pagamento, informe as parcelas.');
	}
	if (n.responsavel) {
		if (!receber) erros.push('O responsável financeiro só vale em nota para cliente que gera títulos a receber.');
		else {
			exigir(PERMISSOES.responsavel, 'informar o responsável financeiro');
			const r = await dados.destinatario('C', n.responsavel, transaction);
			if (!r) erros.push(`O responsável financeiro ${n.responsavel} não existe.`);
			else if (!r.ativo) erros.push(`O responsável financeiro ${r.codigo} - ${r.nome} está inativo.`);
		}
	}
	if (n.adicional) {
		if (n.adicional < 0) erros.push('Adicional financeiro inválido.');
		exigir(PERMISSOES.adicional, 'informar o adicional financeiro');
	}
	if (n.parcelas && n.parcelas.length) {
		if (!geraFinanceiro) erros.push('A transação não gera financeiro: retire as parcelas.');
		n.parcelas.forEach((p, i) => {
			if (!(p.valor > 0)) erros.push(`Parcela ${i + 1}: informe o valor (maior que zero).`);
			if (!p.vencimento) erros.push(`Parcela ${i + 1}: informe o vencimento.`);
			else if (p.vencimento < dataEmissao) erros.push(`Parcela ${i + 1}: o vencimento é anterior à emissão.`);
			if (p.rateio && p.rateio.length) {
				if (n.cliFor !== 'F') erros.push(`Parcela ${i + 1}: o rateio vale só para contas a pagar (destinatário fornecedor).`);
				else exigir(PERMISSOES.ratear, 'ratear as parcelas em planos financeiros');
			}
		});
	}

	if (geraFinanceiro && n.cliFor === 'F' && !n.forma && !(n.parcelas && n.parcelas.length)) erros.push('Informe as parcelas a pagar ou a forma de pagamento.');
	if (n.cliFor === 'F' && n.forma) {
		formaReg = await dados.forma(n.forma, transaction);
		if (!formaReg) erros.push(`A forma de pagamento ${n.forma} não existe.`);
	}
	// Crédito/financeiro pela transação (transacoes.GERA_CREDITO, NF.pas l. 35197): conta a receber só para cliente e
	// conta a pagar só para fornecedor
	const geraCredito = notaDebito ? 'NAO_GERAR' : texto(tr && tr.GERA_CREDITO).toUpperCase() || 'NAO_GERAR';
	if (tr && !regras.GERA_CREDITO.includes(geraCredito)) erros.push(`A transação ${tr.CODIGO} - ${texto(tr.NOME)} tem um tipo de crédito desconhecido (${geraCredito}).`);
	if (geraCredito === 'CONTA_RECEBER' && n.cliFor !== 'C') erros.push(`A transação ${tr.CODIGO} - ${texto(tr.NOME)} gera conta a receber: o destinatário tem de ser um cliente.`);
	if (geraCredito === 'CONTA_PAGAR' && n.cliFor !== 'F') erros.push(`A transação ${tr.CODIGO} - ${texto(tr.NOME)} gera conta a pagar: o destinatário tem de ser um fornecedor.`);

	// Vendedores: o inicial pelo parâmetro e pelo cliente; outro exige 031.03
	const inicial = regras.vendedorInicial({ parametro: par.VENDEDOR_PRINC, vendedorCliente: dest && dest.vendedor, usuario: req && req.userId });
	let vendedores = inicial ? [inicial] : [];
	if (n.vendedores) {
		const iguais = n.vendedores.length === vendedores.length && n.vendedores.every((v, i) => v === vendedores[i]);
		if (!iguais) exigir(PERMISSOES.vendedor, 'trocar o vendedor da nota');
		vendedores = n.vendedores;
		if (vendedores.length) {
			const achados = await b.consultar(`SELECT CODIGO FROM ${b.PUB()}.cad_vend WHERE CODIGO IN (:v)`, { v: vendedores }, transaction).catch(() => null);
			if (achados) {
				const ok = new Set(achados.map((x) => num(x.CODIGO)));
				for (const v of vendedores) if (!ok.has(v)) erros.push(`O vendedor ${v} não existe.`);
			}
		}
	}

	// Permissões que faltam (a 031.01 é conferida antes, pelo controller)
	const faltando = [];
	for (const perm of pedir.values()) if (!(await podeAqui(perm))) faltando.push(perm);

	return {
		erros, faltando, avisos,
		c: {
			n, tr, tipo, devolucaoNota, complementar, serie, empresa, par, dest, exportacao, dataEmissao, produtos, servicos, casasQtde,
			origem, referenciadas, outrasDespesas, geraFinanceiro, geraCredito, receber, plano, forma, formaReg, vendedores, setorNota, tabela, notaDebito,
			perfil, permissoes: PERMISSOES,
		},
	};
}

module.exports = { conferir, ErroNotaSaida, movimenta, pode, MODELOS, conferirTributosDigitados, permissoesDoPerfil };
