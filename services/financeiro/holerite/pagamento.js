const b = require('../baixa/banco');
const titulo = require('../baixa/titulo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');
const regras = require('./regras');

const { ErroHolerite } = regras;

/*
 * Pagamento dos holerites: o título a pagar em aberto para o cadastro de fornecedor do funcionário (achado pelo CPF),
 * pelo serviço de títulos (baixa/titulo.inserirPagar; em aberto, entra na alçada pelo gatilho de ct_pagar), cada
 * operação numa transação:
 *
 *   preparar(codigo)              sugestões do formulário (PgtoHolerite.pas FormShow): fornecedor pelo CPF, documento
 *                                 "MMAAAA/fornecedor", histórico, vencimento hoje e o valor líquido.
 *   gerar(codigo, corpo, ctx)     gera o título de um holerite (SpeedButton3Click) e liga o holerite a ele.
 *   gerarLote(corpo, ctx)         gera os títulos dos holerites escolhidos da competência (u_PagtoHoleriteLote.pas),
 *                                 tudo ou nada: holerite sem fornecedor, sem valor, já pago ou de outra competência
 *                                 recusa o lote inteiro (o desktop pulava esses com uma mensagem por funcionário e
 *                                 gravava o resto).
 *   estornar(codigo)              exclui o título ainda em aberto (mesma exclusão do Contas a pagar) e solta o holerite.
 *
 * ctx: { usuario, empresaLiberada(filial) → boolean }.
 */

/** Confere os cadastros do título (como os Localiza* do desktop). Devolve os nomes usados no histórico. */
async function conferirCadastros(t, p, ctx) {
	if (!(await ctx.empresaLiberada(p.empresa))) throw new ErroHolerite(403, 'A empresa do pagamento não está liberada para você.');
	const um = async (sql, params) => (await b.consultar(sql, params, t))[0] || null;
	const [empresa, plano, tipo, centro, serie, fornecedor] = await Promise.all([
		um(`SELECT FILIAL FROM ${b.PRI()}.empresas WHERE FILIAL = :c`, { c: p.empresa }),
		um(`SELECT CODIGO FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :c AND TIPO = 'O'`, { c: p.plano }),
		um(`SELECT CODIGO FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c AND IFNULL(ATIVO, 'S') <> 'N'`, { c: p.tipo_pagamento }),
		p.centro ? um(`SELECT CODIGO FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c`, { c: p.centro }) : Promise.resolve(true),
		p.serie ? um(`SELECT CODIGO FROM ${b.PRI()}.series WHERE CODIGO = :c AND FILIAL = :f`, { c: p.serie, f: p.empresa }) : Promise.resolve(true),
		p.fornecedor ? um(`SELECT CODIGO, IFNULL(RAZAO_SOCIAL, '') nome FROM ${b.PUB()}.cad_forn WHERE CODIGO = :c`, { c: p.fornecedor }) : Promise.resolve(null),
	]);
	const erros = [];
	if (!empresa) erros.push('Empresa do pagamento não encontrada.');
	if (!plano) erros.push('Plano financeiro não encontrado ou não é uma conta analítica.');
	if (!tipo) erros.push('Tipo de pagamento não encontrado ou inativo.');
	if (!centro) erros.push('Centro de custo não encontrado.');
	if (!serie) erros.push('A série escolhida não é da empresa do pagamento.');
	if (p.fornecedor && !fornecedor) erros.push('Fornecedor não encontrado.');
	if (erros.length) throw new ErroHolerite(422, erros[0], { erros });
	return { fornecedorNome: fornecedor ? String(fornecedor.nome).trim() : '' };
}

/** Holerite que pode gerar pagamento (sem título e com valor). */
function conferirHolerite(h) {
	if (h.titulo > 0) throw new ErroHolerite(409, `Já existe pagamento para o holerite ${h.numero} (título ${h.titulo}).`);
	if (h.liquido <= 0) throw new ErroHolerite(422, `O holerite ${h.numero} não tem valor líquido a pagar.`);
}

async function ligar(t, holerite, codigoTitulo) {
	const ok = await b.executar(`UPDATE ${b.FIN()}.holerites SET LIG_ID_PAGAR = :titulo WHERE CODIGO = :holerite AND LIG_ID_PAGAR <= 0`,
		{ titulo: codigoTitulo, holerite }, t);
	if (ok !== 1) throw new ErroHolerite(409, `O holerite ${holerite} ganhou um pagamento enquanto este era gerado. Atualize a tela.`);
}

/** Sugestões do formulário do pagamento de um holerite. */
async function preparar(codigo) {
	const h = await consulta.lerOuFalhar(codigo);
	conferirHolerite(h);
	const fornecedor = (await consulta.fornecedoresPorCpf([h.cpf])).get(regras.digitos(h.cpf)) || null;
	return {
		holerite: h,
		sugestao: {
			fornecedor,
			documento: regras.documentoPagamento(h.competencia, fornecedor && fornecedor.codigo),
			historico: regras.historicoPagamento(h.competencia, fornecedor ? fornecedor.nome : ''),
			vencimento: b.agora().data,
			valor: h.liquido,
		},
		aviso: fornecedor ? (fornecedor.quantidade > 1 ? `Há ${fornecedor.quantidade} fornecedores com o CPF do funcionário; foi sugerido o ${fornecedor.codigo}.` : '')
			: 'O funcionário não tem cadastro de fornecedor com o mesmo CPF: escolha o fornecedor do pagamento.',
	};
}

/** Gera o título de um holerite. Devolve { holerite, titulo, valor, documento, fornecedor }. */
async function gerar(codigo, corpo, ctx) {
	const dados = regras.validarPagamento(corpo, { dataValida: b.dataValida });
	await consulta.estrutura();
	return b.emTransacao(null, async (t) => {
		const h = await consulta.lerOuFalhar(codigo, t, { travar: true });
		conferirHolerite(h);
		const { fornecedorNome } = await conferirCadastros(t, dados, ctx);
		const historico = dados.historico || regras.historicoPagamento(h.competencia, fornecedorNome);
		const codigoTitulo = await titulo.inserirPagar(t, {
			filial: dados.empresa, documento: dados.documento, fornecedor: dados.fornecedor, valor: h.liquido, data: dados.vencimento, historico,
			plano: dados.plano, centro: dados.centro, tipoPagamento: dados.tipo_pagamento, lancamento: b.agora().data, competencia: h.competencia,
			serie: dados.serie, parcela: 0,
		});
		await ligar(t, h.numero, codigoTitulo);
		return { holerite: h, titulo: codigoTitulo, valor: h.liquido, documento: dados.documento, fornecedor: { codigo: dados.fornecedor, nome: fornecedorNome } };
	});
}

/** Gera os títulos do lote. Devolve { competencia, gerados: [{ holerite, funcionario_nome, titulo, valor, documento, fornecedor }], total }. */
async function gerarLote(corpo, ctx) {
	const dados = regras.validarPagamento(corpo, { lote: true, dataValida: b.dataValida });
	const comp = regras.competencia(corpo.competencia);
	if (!comp) throw new ErroHolerite(422, 'Informe a competência (mês/ano) do lote.');
	await consulta.estrutura();
	return b.emTransacao(null, async (t) => {
		await conferirCadastros(t, dados, ctx);
		const linhas = await b.consultar(`SELECT h.CODIGO codigo, h.COMPETENCIA competencia, h.LIG_ID_PAGAR titulo, (h.TOTAL_VENC - h.TOTAL_DESC) liquido,
				IFNULL(v.NOME, '') nome, IFNULL(v.CPF, '') cpf
			FROM ${b.FIN()}.holerites h LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = h.LIG_ID_FUNC
			WHERE h.CODIGO IN (:lista) ORDER BY v.NOME, h.CODIGO FOR UPDATE`, { lista: dados.holerites }, t);
		const fornecedores = await consulta.fornecedoresPorCpf(linhas.map((l) => l.cpf), t);
		const problemas = [];
		const faltando = dados.holerites.filter((c) => !linhas.some((l) => Number(l.codigo) === c));
		if (faltando.length) problemas.push(`holerite ${faltando.join(', ')} não encontrado`);
		const itens = linhas.map((l) => {
			const fornecedor = fornecedores.get(regras.digitos(l.cpf)) || null;
			const nome = String(l.nome).trim() || `funcionário do holerite ${l.codigo}`;
			if (l.competencia !== comp) problemas.push(`${nome}: holerite ${l.codigo} é da competência ${l.competencia}`);
			else if (Number(l.titulo) > 0) problemas.push(`${nome}: holerite ${l.codigo} já tem pagamento (título ${l.titulo})`);
			else if (!fornecedor) problemas.push(`${nome}: sem cadastro de fornecedor com o mesmo CPF`);
			else if (b.r2(l.liquido) <= 0) problemas.push(`${nome}: holerite ${l.codigo} sem valor líquido`);
			return { codigo: Number(l.codigo), nome, fornecedor, liquido: b.r2(l.liquido) };
		});
		if (problemas.length) {
			throw new ErroHolerite(422, `Não foi possível gerar o lote: ${problemas.slice(0, 3).join('; ')}${problemas.length > 3 ? ` (e mais ${problemas.length - 3})` : ''}. Nenhum pagamento foi gerado.`, { erros: problemas });
		}
		const hoje = b.agora().data;
		const gerados = [];
		for (const i of itens) {
			const documento = regras.documentoPagamento(comp, i.fornecedor.codigo);
			const codigoTitulo = await titulo.inserirPagar(t, {
				filial: dados.empresa, documento, fornecedor: i.fornecedor.codigo, valor: i.liquido, data: dados.vencimento,
				historico: regras.historicoPagamento(comp, i.fornecedor.nome, { lote: true }), plano: dados.plano, centro: dados.centro,
				tipoPagamento: dados.tipo_pagamento, lancamento: hoje, competencia: comp, serie: dados.serie, parcela: 1, comprador: ctx.usuario,
			});
			await ligar(t, i.codigo, codigoTitulo);
			gerados.push({ holerite: i.codigo, funcionario_nome: i.nome, titulo: codigoTitulo, valor: i.liquido, documento, fornecedor: i.fornecedor });
		}
		return { competencia: comp, gerados, total: b.r2(gerados.reduce((s, g) => s + g.valor, 0)) };
	});
}

/** Estorna o pagamento gerado. Devolve { holerite, titulo, titulo_excluido }. */
async function estornar(codigo) {
	await consulta.estrutura();
	return b.emTransacao(null, async (t) => {
		const h = await consulta.lerOuFalhar(codigo, t, { travar: true });
		if (h.titulo <= 0) throw new ErroHolerite(422, `Não foi gerado pagamento para o holerite ${h.numero}.`);
		let excluido = false;
		if (h.situacao !== 'TITULO_EXCLUIDO' && (await gravacao.conferirExclusaoDoTitulo(h.titulo, t))) {
			await gravacao.excluirTitulo(h.titulo, t);
			excluido = true;
		}
		await b.executar(`UPDATE ${b.FIN()}.holerites SET LIG_ID_PAGAR = 0 WHERE CODIGO = :codigo`, { codigo: h.numero }, t);
		return { holerite: h, titulo: h.titulo, titulo_excluido: excluido };
	});
}

module.exports = { preparar, gerar, gerarLote, estornar, conferirCadastros };
