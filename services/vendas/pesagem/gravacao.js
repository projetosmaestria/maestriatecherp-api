const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const titulo = require('../../financeiro/baixa/titulo');
const consulta = require('./consulta');
const regras = require('./regras');
const t = require('./tabelas');

/*
 * Gravação da pesagem (btnAprovaClick/gravaPesagem do cadastro do desktop) e exclusão (btnExcluirClick da lista),
 * numa transação. A pesagem nova ou a próxima pesagem do registro em aberto segue o plano de regras.planejar; a
 * finalizada só tem os dados (e as datas/horas, com a 203.03) alterados.
 *
 * Diferenças do desktop (erros corrigidos), além das de regras.js:
 * - o título a receber do ticket é gerado uma vez por pesagem (o desktop gerava outro a cada alteração: 82 títulos
 *   para 55 tickets em um banco real);
 * - o tipo de recebimento dos parâmetros precisa existir na empresa do título;
 * - a placa que já tem pesagem em aberto só barra a pesagem nova (o desktop também barrava completar a própria
 *   pesagem, com "múltiplas entradas" desligado);
 * - pesagem ligada a uma nota que não existe mais pode ser excluída (o desktop não apagava e não avisava).
 */

/** Confere os cadastros que a pesagem aponta e devolve os campos com o veículo/cavalo ligados pela placa. */
async function conferirCadastros(c, usuario, tr) {
	const erros = [];
	const r = { ...c };
	if (!r.operador) r.operador = usuario.codigo;
	if (!(await consulta.nome('operador', r.operador, tr))) erros.push(`Operador ${r.operador} não encontrado.`);
	// Placa digitada de veículo cadastrado fica ligada ao cadastro (o desktop também ligava ao sair do campo)
	for (const [cod, pl, rotulo] of [['veiculo', 'placa', 'Veículo'], ['cavalo', 'placa_cavalo', 'Cavalo']]) {
		if (r[cod]) {
			const v = await consulta.veiculo({ codigo: r[cod] }, tr);
			if (!v.veiculo) erros.push(`${rotulo} ${r[cod]} não encontrado.`);
			else r[pl] = v.veiculo.placa;
		} else if (r[pl]) {
			const v = await consulta.veiculo({ placa: r[pl] }, tr);
			if (v.veiculo) r[cod] = v.veiculo.codigo;
		}
	}
	for (const [campo, tipo, rotulo] of [['motorista', 'motorista', 'Motorista'], ['cliente', 'cliente', 'Cliente'], ['transportadora', 'fornecedor', 'Transportadora'],
		['fornecedor', 'fornecedor', 'Fornecedor'], ['produto', 'produto', 'Produto']]) {
		if (r[campo] && !(await consulta.nome(tipo, r[campo], tr))) erros.push(`${rotulo} ${r[campo]} não encontrado.`);
	}
	if (r.contato) {
		const [cc] = await b.consultar(`SELECT CLIENTE AS cliente FROM ${b.PUB()}.cli_cont WHERE CODIGO = :c`, { c: r.contato }, tr);
		if (!cc || Number(cc.cliente) !== r.cliente) erros.push('A origem/destino escolhida não é um contato do cliente.');
	}
	if (erros.length) throw new ErroBaixa(422, erros.join(' '));
	return r;
}

/** Valores das colunas de cad_pesagem (só as que o banco tem). */
function linha(e, c, plano, calc) {
	const todas = {
		USUARIO_ID: c.operador, PRODUTO_ID: c.produto, VEICULO_ID: c.veiculo, PLACA_VEICULO: c.placa, CAVALO_ID: c.cavalo, PLACA_CAVALO: c.placa_cavalo,
		DATA_PESAGEM_ENT: plano.data_ent, HORA_PESAGEM_ENT: plano.hora_ent, DATA_PESAGEM_SAI: plano.data_sai, HORA_PESAGEM_SAI: plano.hora_sai,
		PESO_1: plano.peso_1, PESO_2: plano.peso_2, PESO: calc.peso, DIFERENCA_PESO: calc.diferenca, PESO_NOTA: c.peso_nota, PESO_TARA_DESCONTO: plano.tara_desconto,
		TIPO_PESO_1: plano.tipo_peso_1, TIPO_PESO_2: plano.tipo_peso_2, ENTRADASAIDA: plano.situacao,
		TEMPERATURA: c.temperatura, OBSERVACAO: c.observacao, CLIENTE_CONTATO_ID: c.contato, REVISAO: c.revisao, NOTA: c.nota, TRACO: c.traco,
		MOTORISTA_ID: c.motorista, MOTORISTA_NOME: c.motorista_nome, CLIENTE_ID: c.cliente, TRANSPORTADORA_ID: c.transportadora, VALOR_TIKET: c.valor_ticket,
		FORNECEDOR_ID: c.fornecedor,
	};
	return Object.fromEntries(Object.entries(todas).filter(([k]) => e.pesagem.has(k)));
}

/** A primeira pesagem do registro novo, a próxima do registro em aberto ou nenhuma (finalizada). */
async function definirPesagem({ atual, body, c, par, usuario, tr }) {
	const finalizada = atual && atual.situacao === 'ENTRADA_SAIDA';
	if (finalizada) {
		if (body.data_ent === undefined) return { pesagem: null, datas: null };
		if (!usuario.pode.alterar_data) throw new ErroBaixa(403, `Você não tem permissão para alterar a data e a hora da pesagem (${t.PERMISSOES.alterar_data}).`);
		const d = regras.lerDatas(body);
		if (d.erro) throw new ErroBaixa(422, d.erro);
		return { pesagem: null, datas: d.datas };
	}
	const pesagem = regras.lerPeso(body, { balanca: par.balanca, podeManual: usuario.pode.manual });
	if (pesagem.erro === 'manual') {
		throw new ErroBaixa(403, `Você não tem permissão para a pesagem manual (${t.PERMISSOES.manual} - ${t.NOMES_PERMISSOES[t.PERMISSOES.manual]}): use o peso da balança.`);
	}
	if (pesagem.erro) throw new ErroBaixa(422, pesagem.erro);
	if (atual) {
		if (atual.situacao === 'TARA' && !c.veiculo) throw new ErroBaixa(422, 'A tara precisa de um veículo cadastrado.');
		return { pesagem, etapa: null };
	}
	let etapa = t.ETAPAS_NOVA[String(body.etapa || '').toUpperCase()] ? String(body.etapa).toUpperCase() : 'ENTRADA';
	const v = c.placa ? await consulta.veiculo({ placa: c.placa, codigo: c.veiculo }, tr) : { tara_hoje: null, aberta: null };
	// Veículo com tara pesada hoje: a pesagem nova é a saída, com a tara como entrada (LocalizaVeiculo do desktop)
	const taraHoje = etapa !== 'TARA' ? v.tara_hoje : null;
	if (taraHoje) etapa = 'SAIDA';
	if (etapa === 'TARA' && !c.veiculo) throw new ErroBaixa(422, 'A tara precisa de um veículo cadastrado: escolha o veículo pela placa.');
	if (par.tara_na_entrada && c.tara_desconto > 0 && etapa !== 'ENTRADA') {
		throw new ErroBaixa(422, 'Com "tara na entrada" ligado nos parâmetros, a tara/desconto só vale na pesagem de entrada.');
	}
	if (!par.multiplas_entradas && v.aberta) {
		throw new ErroBaixa(409, `Existe pesagem sem finalizar para essa placa (pesagem ${v.aberta.id}, ${v.aberta.situacao_nome.toLowerCase()}). Finalize-a antes de começar outra.`);
	}
	return { pesagem, etapa, taraHoje };
}

/** Título a receber do ticket (uma vez por pesagem), com o tipo de recebimento dos parâmetros. */
async function gerarTituloTicket({ id, c, par, ctx, tr }) {
	if (!par.ticket_gera_recebimento || !(c.valor_ticket > 0) || !c.cliente) return null;
	const existente = await consulta.tituloTicket(id, tr);
	if (existente) return { ...existente, novo: false };
	const permitidas = ctx.empresas || [];
	const empresa = c.empresa || (permitidas.length === 1 ? permitidas[0] : 0);
	if (!empresa) throw new ErroBaixa(422, 'Escolha a empresa do título a receber do ticket.');
	if (!permitidas.includes(empresa)) throw new ErroBaixa(403, `A empresa ${empresa} não está liberada para você.`);
	const [tipo] = await b.consultar(`SELECT CODIGO FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c AND FILIAL = :f`, { c: par.tipo_recebimento_ticket, f: empresa }, tr);
	if (!tipo) {
		throw new ErroBaixa(422, `O tipo de recebimento ${par.tipo_recebimento_ticket} dos parâmetros da pesagem não existe na empresa ${empresa}. Ajuste os parâmetros ou deixe o valor do ticket em branco.`);
	}
	const hoje = b.agora().data;
	const { tamanhoDocumento } = await consulta.estrutura();
	const codigo = await titulo.inserirReceber(tr, {
		filial: empresa, documento: t.documentoTicket(id, tamanhoDocumento), cliente: c.cliente, valor: c.valor_ticket, data: hoje, historico: t.historicoTicket(id),
		tipoRecebimento: par.tipo_recebimento_ticket, tamanhoDocumento,
	});
	return { codigo: Number(codigo), valor: c.valor_ticket, empresa, novo: true };
}

/**
 * Grava a pesagem nova (id = null) ou a do registro existente. ctx: { empresas: empresas liberadas para o título
 * do ticket, tr: transação de quem chama (opcional) }. Devolve { id, antes, depois, titulo, plano }.
 */
async function gravar(id, body = {}, usuario, ctx = {}) {
	const e = await consulta.exigirTabela();
	const { campos, erros } = regras.lerCampos(body);
	if (erros.length) throw new ErroBaixa(422, erros.join(' '));
	return b.emTransacao(ctx.tr || null, async (tr) => {
		const par = await consulta.parametros(tr);
		const atual = id ? await consulta.ler(id, { tr, travar: true }) : null;
		const c = await conferirCadastros(campos, usuario, tr);
		const faltam = regras.conferirObrigatorios(c, par.obrigatorios);
		if (faltam.length) throw new ErroBaixa(422, faltam.join(' '));
		const def = await definirPesagem({ atual, body, c, par, usuario, tr });
		const plano = regras.planejar({
			atual, etapa: def.etapa, pesagem: def.pesagem, agora: b.agora(), taraHoje: def.taraHoje, taraNaEntrada: par.tara_na_entrada,
			taraDesconto: c.tara_desconto, datas: def.datas,
		});
		const calc = regras.calcular({ ...plano, peso_nota: c.peso_nota });
		const valores = linha(e, c, plano, calc);
		let codigo = atual ? atual.id : 0;
		if (atual) {
			await b.executar(`UPDATE ${b.PRI()}.cad_pesagem SET ${Object.keys(valores).map((k) => `${k} = :${k}`).join(', ')} WHERE ID = :id`, { ...valores, id: codigo }, tr);
		} else {
			const cols = { NOTA_ID: 0, ORCAMENTO_ID: 0, ...valores };
			codigo = await b.inserir(`INSERT INTO ${b.PRI()}.cad_pesagem (${Object.keys(cols).join(', ')}) VALUES (${Object.keys(cols).map((k) => `:${k}`).join(', ')})`, cols, tr);
		}
		if (plano.tara_veiculo) {
			const agora = b.agora();
			await b.executar(`UPDATE ${b.PUB()}.cad_veic SET PESO_TARA = :peso, DATA_TARA = :data, HORA_TARA = :hora WHERE CODIGO = :v`,
				{ peso: plano.peso_1, data: agora.data, hora: agora.hora.slice(0, 5), v: c.veiculo }, tr);
		}
		const tit = await gerarTituloTicket({ id: codigo, c, par, ctx, tr });
		const depois = await consulta.ler(codigo, { tr });
		return { id: Number(codigo), antes: atual, depois, titulo: tit, plano };
	});
}

/**
 * Exclui as pesagens (203.04), um código ou "1,2,3". Tudo ou nada: com alguma ligada a uma nota fiscal que existe,
 * nenhuma é excluída. Devolve [{ antes, titulo }].
 */
async function excluir(ids, ctx = {}) {
	await consulta.exigirTabela();
	const codigos = [...new Set(String(ids).split(',').map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0))].sort((x, y) => x - y);
	if (!codigos.length) throw new ErroBaixa(422, 'Informe a pesagem a excluir.');
	if (codigos.length > t.LIMITE_EXCLUSAO) throw new ErroBaixa(422, `Exclua até ${t.LIMITE_EXCLUSAO} pesagens por vez.`);
	return b.emTransacao(ctx.tr || null, async (tr) => {
		const lidas = [];
		for (const id of codigos) lidas.push(await consulta.ler(id, { tr, travar: true }));
		const presas = lidas.filter((p) => p.nota_id && p.numero_nf);
		if (presas.length) {
			if (codigos.length === 1) throw new ErroBaixa(409, `Não é permitida a exclusão de pesagem ligada a uma nota fiscal (nota ${presas[0].numero_nf}).`);
			const lista = presas.map((p) => `Pesagem ${p.id} (nota ${p.numero_nf})`);
			throw new ErroBaixa(409, `Nenhuma pesagem foi excluída. Desmarque as ligadas a uma nota fiscal e exclua as demais:<br>${lista.join('<br>')}`, lista);
		}
		const feitas = [];
		for (const p of lidas) {
			await b.executar(`DELETE FROM ${b.PRI()}.cad_pesagem WHERE ID = :id`, { id: p.id }, tr);
			feitas.push({ antes: p, titulo: await consulta.tituloTicket(p.id, tr) });
		}
		return feitas;
	});
}

/** Origem/destino nova (contato do cliente, cli_cont), como o "Adiciona Destino/Origem" do cadastro do desktop. */
async function novoContato(body = {}) {
	const limpo = (v) => String(v ?? '').trim();
	const c = { cliente: Number(body.cliente) || 0, identificador: limpo(body.identificador), nome: limpo(body.nome), telefone: limpo(body.telefone) };
	const erros = [];
	const cliente = c.cliente ? await consulta.nome('cliente', c.cliente) : '';
	if (!cliente) erros.push('Escolha o cliente antes de cadastrar a origem/destino.');
	if (!c.nome) erros.push('Informe o nome da origem/destino.');
	for (const [campo, rotulo] of [['identificador', 'O identificador'], ['nome', 'O nome'], ['telefone', 'O telefone']]) {
		if (c[campo].length > t.TAMANHOS_CONTATO[campo]) erros.push(`${rotulo} aceita até ${t.TAMANHOS_CONTATO[campo]} caracteres.`);
	}
	if (erros.length) throw new ErroBaixa(422, erros.join(' '));
	const iguais = (x, y) => x.toLowerCase() === y.toLowerCase();
	const texto = [c.identificador, c.nome].filter(Boolean).join(' / ');
	const repetido = (await consulta.contatos(c.cliente)).find((x) => iguais(x.texto, texto));
	if (repetido) throw new ErroBaixa(409, `O cliente já tem a origem/destino "${repetido.texto}": escolha-a na lista.`);
	const salvo = await require('../../geral/cliente_contato').create({ cliente_id: c.cliente, identificador: c.identificador, nome: c.nome, telefone: c.telefone });
	return { codigo: Number(salvo.codigo), texto, cliente: c.cliente, cliente_nome: cliente };
}

module.exports = { gravar, excluir, novoContato };
