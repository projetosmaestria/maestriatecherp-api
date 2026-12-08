const b = require('../baixa/banco');
const cadastros = require('../transferencia_contas');
const cat = require('./catalogo');
const consulta = require('./consulta');
const regras = require('./regras');

/*
 * Gravação da Solicitação de viagem (CadSolicitacaoViagem.pas, SolicitacaoViagem.pas e
 * MotivoRejeicaoSolicitacaoViagem.pas do desktop). Tudo numa transação, com a solicitação travada.
 *
 * Como o desktop:
 *   - a solicitação nasce "Aguardando" e só é alterada enquanto aguarda;
 *   - o valor do adiantamento é a soma das despesas;
 *   - aprovar com adiantamento gera o título a pagar ao fornecedor do solicitante (achado pelo CPF ou criado com os
 *     dados do colaborador), documento "Desp.Viagem: N", e o débito conciliado na conta escolhida;
 *   - rejeitar pede o motivo; o estorno volta a rejeitada para "Aguardando" e apaga o motivo.
 * Correções (docs/solicitacao_viagem/01_levantamento.md):
 *   - o título do adiantamento nasce baixado (o desktop lançava o débito na conta, mas deixava o título em aberto);
 *   - o fornecedor ligado ao colaborador (FORNECEDOR_COPIA_ID) é usado antes da busca por CPF;
 *   - cabeçalho e despesas gravados juntos (o desktop apagava e regravava as despesas fora de transação);
 *   - sem 201.01 o valor unitário é o do cadastro da despesa (o desktop só travava o campo na tela);
 *   - despesas e veículo conferidos no banco; uma solicitação aprovada não pode ser rejeitada nem excluída.
 *
 * `acesso` = { usuario, verTodas, filiais, podeOutros (201.02), podeVeiculo (201.03), podeValor (201.01),
 *              filialLiberada(filial) => Promise<boolean>, visivelConta(conta) => Promise<boolean> }.
 */

class ErroViagem extends Error {
	constructor(status, mensagem, erros) {
		super(mensagem);
		this.status = status;
		this.erros = erros || [mensagem];
	}
}

const n = (v) => Number(v) || 0;
const falhar = (status, erros, resumo) => {
	throw new ErroViagem(status, erros.length > 1 ? resumo : erros[0], erros);
};
const servicoBaixa = () => require('../baixa');

/** Solicitação travada (FOR UPDATE) e visível para quem grava, ou 404. */
async function travar(codigo, acesso, t) {
	const [s] = await b.consultar(`SELECT ID FROM ${cat.FIN()}.cad_solicitacao_viagem WHERE ID = :codigo FOR UPDATE`, { codigo: n(codigo) }, t);
	if (!s || !(await consulta.visivel(codigo, acesso, t))) throw new ErroViagem(404, `A solicitação de viagem ${codigo} não foi encontrada.`);
	return consulta.cabecalho(codigo, t);
}

const ident = (s) => `A solicitação ${s.codigo}`;

/** Confere empresa, solicitante, veículo, plano/centro e despesas no banco; devolve as despesas lidas. */
async function conferirCadastros(d, t) {
	const erros = [];
	const [empresa] = await b.consultar(`SELECT FILIAL FROM ${cat.PRI()}.empresas WHERE FILIAL = :f`, { f: d.empresa }, t);
	if (!empresa) erros.push(`A empresa ${d.empresa} não existe.`);
	const [colab] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, ATIVO AS ativo FROM ${cat.PUB()}.cad_vend WHERE CODIGO = :c`, { c: d.colaborador }, t);
	if (!colab) erros.push(`O solicitante ${d.colaborador} não existe.`);
	if (d.veiculo) {
		const [veic] = await b.consultar(`SELECT CODIGO FROM ${cat.PUB()}.cad_veic WHERE CODIGO = :v`, { v: d.veiculo }, t);
		if (!veic) erros.push(`O veículo ${d.veiculo} não existe.`);
	}
	if (d.plano) {
		const plano = await cadastros.lerPlano(d.plano, t);
		if (!plano) erros.push(`O plano financeiro ${d.plano} não existe.`);
		else if (!plano.operacional) erros.push(`O plano financeiro ${plano.codigo} - ${plano.nome} não é operacional.`);
		else if (!plano.ativo) erros.push(`O plano financeiro ${plano.codigo} - ${plano.nome} está inativo.`);
	}
	if (d.centro) {
		const centro = await cadastros.lerCentro(d.centro, t);
		if (!centro) erros.push(`O centro de custo ${d.centro} não existe.`);
		else if (!centro.ativo) erros.push(`O centro de custo ${centro.codigo} - ${centro.nome} está inativo.`);
	}
	const codigos = d.itens.map((i) => i.despesa);
	const lidas = codigos.length ? await b.consultar(`SELECT ID AS codigo, TRIM(DESCRICAO) AS descricao, IFNULL(VALOR, 0) AS valor, IFNULL(ATIVO, 'S') AS ativo
		FROM ${cat.FIN()}.despesas_viagem WHERE ID IN (:codigos)`, { codigos }, t) : [];
	const despesas = new Map(lidas.map((x) => [n(x.codigo), { ...x, codigo: n(x.codigo), valor: regras.r2(x.valor) }]));
	return { erros, colab, despesas };
}

/**
 * Inclui (codigo = 0) ou altera uma solicitação "Aguardando". Devolve { codigo, antes, depois, logs }.
 */
async function salvar(entrada, acesso, codigo = 0, { transaction = null } = {}) {
	const d = regras.normalizar(entrada);
	const erros = regras.validar(d);
	if (erros.length) falhar(422, erros, 'Confira os dados da solicitação de viagem.');

	return b.emTransacao(transaction, async (t) => {
		const antes = codigo ? await travar(codigo, acesso, t) : null;
		if (antes && antes.status !== 'AGUARDANDO') {
			throw new ErroViagem(409, `${ident(antes)} está ${antes.status_texto.toLowerCase()}: só dá para alterar enquanto aguarda aprovação.`);
		}
		const outro = d.colaborador !== n(acesso.usuario) && (!antes || d.colaborador !== antes.colaborador);
		if (outro && !acesso.podeOutros) throw new ErroViagem(403, 'Você não tem permissão para solicitar viagem para outro colaborador (201.02 - Solicita para outros).');
		if (acesso.filialLiberada && !(await acesso.filialLiberada(d.empresa))) throw new ErroViagem(403, `A empresa ${d.empresa} não está liberada para você.`);

		// Veículo específico só com 201.03; sem ela, fica o que já estava (ou nenhum)
		if (!acesso.podeVeiculo) d.veiculo = d.solicita_veiculo === 'S' && antes && antes.solicita_veiculo === 'S' ? antes.veiculo : 0;

		const conf = await conferirCadastros(d, t);
		const anteriores = antes ? new Map((await consulta.itens(antes.codigo, t)).map((i) => [i.despesa, i])) : new Map();
		d.itens.forEach((i, k) => {
			const despesa = conf.despesas.get(i.despesa);
			if (!despesa) { conf.erros.push(`Despesa da linha ${k + 1}: a despesa ${i.despesa} não existe.`); return; }
			if (despesa.ativo === 'N' && !anteriores.has(i.despesa)) conf.erros.push(`A despesa ${despesa.codigo} - ${despesa.descricao} está inativa.`);
			if (!acesso.podeValor) i.valor_unitario = anteriores.has(i.despesa) ? anteriores.get(i.despesa).valor_unitario : despesa.valor;
			i.valor_total = regras.r2(i.quantidade * i.valor_unitario);
		});
		d.valor_total = regras.total(d.itens);
		if (d.itens.length && d.valor_total <= 0) conf.erros.push('O valor das despesas tem de ser maior que zero.');
		if (conf.erros.length) falhar(422, conf.erros, 'Confira os dados da solicitação de viagem.');

		const hoje = b.agora().data;
		const valores = {
			FILIAL_ID: d.empresa, VENDEDOR_ID: d.colaborador, DATA_SAIDA: d.data_saida, HORA_SAIDA: d.hora_saida, DATA_RETORNO: d.data_retorno,
			HORA_RETORNO: d.hora_retorno, DESTINO: d.destino, SOLICITA_ADIANTAMENTO: d.solicita_adiantamento, SOLICITA_VEICULO: d.solicita_veiculo,
			VEICULO_ID: d.veiculo, VALOR_ADIANTAMENTO: d.valor_total, OBSERVACAO: d.observacao, CENTRO_CUSTO: d.plano, LIG_ID_CENTROCUSTO: d.centro,
		};
		let id = n(codigo);
		if (id) {
			Object.assign(valores, { DATA_ALTERACAO: hoje, ALTERACAO_SOLICITANTE_ID: n(acesso.usuario) });
			await b.executar(`UPDATE ${cat.FIN()}.cad_solicitacao_viagem SET ${Object.keys(valores).map((c) => `${c} = :${c}`).join(', ')} WHERE ID = :id`, { ...valores, id }, t);
			await b.executar(`DELETE FROM ${cat.FIN()}.item_solicitacao_viagem WHERE SOLICITACAO_VIAGEM_ID = :id`, { id }, t);
		} else {
			Object.assign(valores, { DATA_CADASTRO: hoje, CADASTRO_SOLICITANTE_ID: n(acesso.usuario), STATUS: 'AGUARDANDO', MOTIVO_REJEICAO: '' });
			id = await b.inserir(`INSERT INTO ${cat.FIN()}.cad_solicitacao_viagem (${Object.keys(valores).join(', ')})
				VALUES (${Object.keys(valores).map((c) => `:${c}`).join(', ')})`, valores, t);
		}
		for (const i of d.itens) {
			await b.inserir(`INSERT INTO ${cat.FIN()}.item_solicitacao_viagem (SOLICITACAO_VIAGEM_ID, DESPESAS_VIAGEM_ID, QUANTIDADE, VALOR_UNITARIO, VALOR_TOTAL)
				VALUES (:id, :despesa, :quantidade, :valor_unitario, :valor_total)`, { id, ...i }, t);
		}
		const depois = await consulta.cabecalho(id, t);
		const nome = conf.colab ? conf.colab.nome : d.colaborador;
		const logs = [[antes ? '2' : '1', `Solicitação de viagem N.º ${id} de ${nome} - Destino: ${d.destino} foi ${antes ? 'alterada' : 'cadastrada'}`]];
		return { codigo: id, antes, depois, logs };
	});
}

const CAMPOS_FORNECEDOR = { NOME: 'nome', CPF: 'CPF', CEP: 'CEP', CIDADE: 'cidade', ESTADO: 'UF' };

/**
 * Fornecedor do solicitante para o adiantamento: o ligado ao colaborador (FORNECEDOR_COPIA_ID), o de mesmo CPF ou um
 * novo com os dados do colaborador (como o desktop e a cópia do cadastro de colaboradores). Devolve { codigo, nome, criado }.
 */
async function fornecedorDoSolicitante(colaborador, t) {
	const [v] = await b.consultar(`SELECT CODIGO, NOME, APELIDO, CPF, RG, ENDERECO, NUMERO, COMPLEMENTO, BAIRRO, CIDADE, ESTADO, CEP, COD_CIDADE_IBGE,
			TELEFONE, CELULAR, EMAIL, IFNULL(FORNECEDOR_COPIA_ID, 0) AS FORNECEDOR_COPIA_ID
		FROM ${cat.PUB()}.cad_vend WHERE CODIGO = :c FOR UPDATE`, { c: n(colaborador) }, t);
	if (!v) throw new ErroViagem(422, `O solicitante ${colaborador} não existe.`);
	const nomeForn = `COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL))`;
	if (n(v.FORNECEDOR_COPIA_ID) > 0) {
		const [f] = await b.consultar(`SELECT CODIGO AS codigo, ${nomeForn} AS nome FROM ${cat.PUB()}.cad_forn WHERE CODIGO = :f`, { f: n(v.FORNECEDOR_COPIA_ID) }, t);
		if (f) return { codigo: n(f.codigo), nome: f.nome || '', criado: false };
	}
	const doc = regras.documento(v.CPF);
	if (doc) {
		const [f] = await b.consultar(`SELECT CODIGO AS codigo, ${nomeForn} AS nome FROM ${cat.PUB()}.cad_forn
			WHERE REPLACE(REPLACE(REPLACE(CNPJ, '.', ''), '/', ''), '-', '') = :doc ORDER BY IF(ATIVO = 'S', 0, 1), CODIGO LIMIT 1`, { doc }, t);
		if (f) {
			await b.executar(`UPDATE ${cat.PUB()}.cad_vend SET FORNECEDOR_COPIA_ID = :f WHERE CODIGO = :c`, { f: n(f.codigo), c: n(v.CODIGO) }, t);
			return { codigo: n(f.codigo), nome: f.nome || '', criado: false };
		}
	}
	const faltam = Object.entries(CAMPOS_FORNECEDOR).filter(([coluna]) => (coluna === 'CPF' ? !doc : !String(v[coluna] || '').trim())).map(([, rotulo]) => rotulo);
	if (faltam.length) {
		throw new ErroViagem(422, `O solicitante ${v.CODIGO} - ${String(v.NOME || '').trim()} não tem fornecedor e faltam dados para criar um (${faltam.join(', ')}). Revise o cadastro do colaborador.`);
	}
	const codigo = await b.inserir(`INSERT INTO ${cat.PUB()}.cad_forn (RAZAO_SOCIAL, NOME_FANTASIA, FIS_JUR, CNPJ, INSCRICAO, ENDERECO, NUMERO, COMPLEMENTO, BAIRRO,
			CIDADE, ESTADO, CEP, COD_CIDADE_IBGE, TELEFONE, CELULAR, EMAIL, ATIVO, DATA_CADASTRO, VENDEDOR_COPIA_ID, OBSERVACOES)
		VALUES (:nome, :apelido, :fj, :cpf, :rg, :endereco, :numero, :complemento, :bairro, :cidade, :estado, :cep, :ibge, :telefone, :celular, :email, 'S', CURDATE(), :codigo, '')`, {
		nome: String(v.NOME || '').trim().slice(0, 100), apelido: String(v.APELIDO || v.NOME || '').trim().slice(0, 100), fj: doc.length === 14 ? 'J' : 'F',
		cpf: v.CPF, rg: v.RG || '', endereco: v.ENDERECO || '', numero: v.NUMERO || '', complemento: v.COMPLEMENTO || '', bairro: v.BAIRRO || '',
		cidade: v.CIDADE || '', estado: v.ESTADO || '', cep: v.CEP || '', ibge: n(v.COD_CIDADE_IBGE), telefone: v.TELEFONE || '', celular: v.CELULAR || '',
		email: v.EMAIL || '', codigo: n(v.CODIGO),
	}, t);
	await b.executar(`UPDATE ${cat.PUB()}.cad_vend SET FORNECEDOR_COPIA_ID = :f WHERE CODIGO = :c`, { f: codigo, c: n(v.CODIGO) }, t);
	return { codigo: n(codigo), nome: String(v.NOME || '').trim(), criado: true };
}

/** Confere conta, plano, centro e tipo de pagamento do adiantamento (conta travada). */
async function conferirPagamento(a, acesso, t) {
	const erros = [];
	const conta = await cadastros.lerConta(a.conta, { visivel: acesso.visivelConta || null, transacao: t, travar: true });
	if (!conta) erros.push(`Conta movimento ${a.conta} não encontrada ou não liberada para você.`);
	else if (conta.tipo_conta === 'C') erros.push(`A conta ${conta.codigo} - ${conta.nome} é do tipo caixa: escolha uma conta bancária.`);
	else if (!conta.ativa) erros.push(`A conta ${conta.codigo} - ${conta.nome} está inativa.`);
	const plano = await cadastros.lerPlano(a.plano, t);
	if (!plano) erros.push(`Plano financeiro ${a.plano} não encontrado.`);
	else if (!plano.operacional) erros.push(`O plano financeiro ${plano.codigo} - ${plano.nome} não é operacional.`);
	else if (!plano.ativo) erros.push(`O plano financeiro ${plano.codigo} - ${plano.nome} está inativo.`);
	if (a.centro) {
		const centro = await cadastros.lerCentro(a.centro, t);
		if (!centro) erros.push(`Centro de custo ${a.centro} não encontrado.`);
		else if (!centro.ativo) erros.push(`O centro de custo ${centro.codigo} - ${centro.nome} está inativo.`);
	}
	const [tipo] = await b.consultar(`SELECT CODIGO FROM ${cat.FIN()}.tip_rece WHERE CODIGO = :c AND IFNULL(ATIVO, 'S') <> 'N'`, { c: a.tipo_pagamento }, t);
	if (!tipo) erros.push(`O tipo de pagamento ${a.tipo_pagamento} não existe ou está inativo.`);
	if (erros.length) falhar(422, erros, 'Confira os dados do pagamento do adiantamento.');
	return { conta, plano };
}

/** Troca a situação de uma solicitação travada (com quem e quando alterou). */
async function mudarStatus(t, codigo, status, acesso, extras = {}) {
	const valores = { STATUS: status, DATA_ALTERACAO: b.agora().data, ALTERACAO_SOLICITANTE_ID: n(acesso.usuario), ...extras };
	await b.executar(`UPDATE ${cat.FIN()}.cad_solicitacao_viagem SET ${Object.keys(valores).map((c) => `${c} = :${c}`).join(', ')} WHERE ID = :codigo`,
		{ ...valores, codigo: n(codigo) }, t);
}

/**
 * Aprova uma solicitação "Aguardando". Com adiantamento (e valor), gera o título a pagar já baixado e conciliado na
 * conta escolhida, ao fornecedor do solicitante. Devolve { codigo, antes, depois, pagamento, fornecedor, logs }.
 */
async function aprovar(codigo, entrada, acesso, { transaction = null } = {}) {
	const a = regras.normalizarAprovacao(entrada);
	return b.comTravaCodBaixa(() => b.emTransacao(transaction, async (t) => {
		const antes = await travar(codigo, acesso, t);
		if (antes.status !== 'AGUARDANDO') throw new ErroViagem(409, `${ident(antes)} já está ${antes.status_texto.toLowerCase()}.`);
		if (acesso.filialLiberada && !(await acesso.filialLiberada(antes.empresa))) throw new ErroViagem(403, `A empresa ${antes.empresa} não está liberada para você.`);
		const adiantamento = antes.solicita_adiantamento === 'S' && antes.valor_total > 0;
		if (!a.plano) a.plano = antes.plano;
		if (!a.centro) a.centro = antes.centro;
		const erros = regras.validarAprovacao(a, { adiantamento });
		if (erros.length) falhar(422, erros, 'Confira os dados do pagamento do adiantamento.');

		const logs = [];
		let pagamento = 0;
		let fornecedor = null;
		if (adiantamento) {
			await conferirPagamento(a, acesso, t);
			fornecedor = await fornecedorDoSolicitante(antes.colaborador, t);
			if (fornecedor.criado) logs.push(['1', `Fornecedor ${fornecedor.codigo} - ${fornecedor.nome} cadastrado com os dados do colaborador ${antes.colaborador} (adiantamento de viagem)`]);
			pagamento = await servicoBaixa().gerarPagamentoBaixado(t, logs, {
				data: b.agora().data, centro: a.centro, valor: antes.valor_total, plano: a.plano, filial: antes.empresa, fornecedor: fornecedor.codigo,
				conta: a.conta, tipoPagamento: a.tipo_pagamento, documento: regras.documentoAdiantamento(antes.codigo),
				historico: regras.historicoAdiantamento(antes.codigo, antes.destino),
			});
		}
		await mudarStatus(t, antes.codigo, 'APROVADA', acesso, adiantamento ? {
			CONTAS_PAGAR_ID: pagamento, RECEBIMENTO_ID: a.tipo_pagamento, CONTA_ID: a.conta, CENTRO_CUSTO: a.plano, LIG_ID_CENTROCUSTO: a.centro,
		} : {});
		logs.push(['5', `Solicitação de viagem N.º ${antes.codigo} de ${antes.colaborador_nome} foi aprovada${pagamento ? ` - Contas a pagar: ${pagamento}` : ''}`]);
		const depois = await consulta.cabecalho(antes.codigo, t);
		return { codigo: antes.codigo, antes, depois, pagamento, fornecedor, logs };
	}));
}

/** Rejeita uma solicitação "Aguardando" com o motivo. Devolve { codigo, antes, depois, logs }. */
async function rejeitar(codigo, motivo, acesso, { transaction = null } = {}) {
	const texto = String(motivo ?? '').trim();
	if (!texto) throw new ErroViagem(422, 'Informe o motivo da rejeição.');
	if (texto.length > regras.LIMITES.motivo) throw new ErroViagem(422, `O motivo passa de ${regras.LIMITES.motivo} caracteres.`);
	return b.emTransacao(transaction, async (t) => {
		const antes = await travar(codigo, acesso, t);
		if (antes.status !== 'AGUARDANDO') throw new ErroViagem(409, `${ident(antes)} já está ${antes.status_texto.toLowerCase()}.`);
		await mudarStatus(t, antes.codigo, 'REJEITADA', acesso, { MOTIVO_REJEICAO: texto });
		const depois = await consulta.cabecalho(antes.codigo, t);
		return { codigo: antes.codigo, antes, depois, logs: [['5', `Solicitação de viagem N.º ${antes.codigo} de ${antes.colaborador_nome} foi rejeitada. Motivo: ${texto}`]] };
	});
}

/** Estorna uma solicitação rejeitada para "Aguardando" (apaga o motivo), como o desktop. */
async function estornar(codigo, acesso, { transaction = null } = {}) {
	return b.emTransacao(transaction, async (t) => {
		const antes = await travar(codigo, acesso, t);
		if (antes.status !== 'REJEITADA') throw new ErroViagem(409, `Só uma solicitação rejeitada volta para "Aguardando"; ${ident(antes).toLowerCase()} está ${antes.status_texto.toLowerCase()}.`);
		await mudarStatus(t, antes.codigo, 'AGUARDANDO', acesso, { MOTIVO_REJEICAO: '' });
		const depois = await consulta.cabecalho(antes.codigo, t);
		return { codigo: antes.codigo, antes, depois, logs: [['5', `Solicitação de viagem N.º ${antes.codigo} de ${antes.colaborador_nome} voltou para Aguardando (estorno da rejeição)`]] };
	});
}

/** Exclui solicitações aguardando ou rejeitadas, sem pagamento (tudo ou nada). Devolve { excluidas, logs }. */
async function excluir(codigos, acesso, { transaction = null } = {}) {
	const lista = [...new Set((Array.isArray(codigos) ? codigos : [codigos]).map(n).filter((c) => c > 0))].sort((x, y) => x - y);
	if (!lista.length) throw new ErroViagem(422, 'Nenhuma solicitação de viagem selecionada.');
	return b.emTransacao(transaction, async (t) => {
		const lidas = [];
		const erros = [];
		for (const c of lista) {
			const s = await travar(c, acesso, t);
			if (s.status === 'APROVADA' || s.pagamento) erros.push(`${ident(s)} está aprovada${s.pagamento ? ` e tem o pagamento ${s.pagamento}` : ''}: não pode ser excluída.`);
			lidas.push(s);
		}
		if (erros.length) falhar(409, lista.length > 1 ? [...erros, 'Nenhuma foi excluída.'] : erros, 'Há solicitações aprovadas entre as escolhidas. Nenhuma foi excluída.');
		await b.executar(`DELETE FROM ${cat.FIN()}.item_solicitacao_viagem WHERE SOLICITACAO_VIAGEM_ID IN (:lista)`, { lista }, t);
		await b.executar(`DELETE FROM ${cat.FIN()}.cad_solicitacao_viagem WHERE ID IN (:lista)`, { lista }, t);
		return { excluidas: lidas, logs: lidas.map((s) => ['3', `Solicitação de viagem N.º ${s.codigo} de ${s.colaborador_nome} - Destino: ${s.destino} foi excluída`]) };
	});
}

module.exports = { ErroViagem, conferirCadastros, salvar, fornecedorDoSolicitante, conferirPagamento, aprovar, rejeitar, estornar, excluir };
