const b = require('../baixa/banco');
const caixa = require('../caixa_balcao');
const regras = require('./regras');
const consulta = require('./consulta');
const vencimentos = require('../../../utils/vencimento');

/*
 * Novo, Alterar e Excluir dos cheques recebidos (CADCHEQUES.pas e CHEQUES.pas do desktop). Cada gravação roda numa
 * transação e trava o cheque (FOR UPDATE) antes de conferir. Diferenças de propósito:
 *   - cheque repetido (mesmo banco, agência, conta e número, sem diferenciar maiúsculas) é recusado (o desktop gravava);
 *   - a empresa do cheque é gravada de verdade (o desktop voltava sempre para 000) e só com o parâmetro
 *     "Empresa no cheque descontado" (EMPRESA_CHEQUE_DESCONTADO = 'S');
 *   - excluir um cheque do caixa desfaz a troca e regrava os saldos da sessão (o desktop só desfazia a troca).
 * Os saldos da sessão de caixa (mov_caixa.SALDO_*) são regravados por caixa_balcao.gravarSaldos (Recalcular_SaldosCaixa
 * do desktop), nunca somados aqui: o cálculo é o mesmo do serviço de caixa.
 * Não conhece HTTP: as regras quebradas viram ErroBaixa (status + mensagem).
 */

const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);
const valorDe = (v) => b.r2(typeof v === 'string' ? Number(v.replace(/\./g, '').replace(',', '.')) : v);
const texto = (v, max) => String(v ?? '').trim().slice(0, max);

/** Parâmetro do sistema "Empresa no cheque descontado" (habilita a empresa no cheque). */
async function empresaNoCheque(t) {
	const [p] = await b.consultar(`SELECT EMPRESA_CHEQUE_DESCONTADO AS v FROM ${b.PRI()}.parametros LIMIT 1`, {}, t).catch(() => []);
	return String(p && p.v || '').toUpperCase() === 'S';
}

async function exigirCheque(t, codigo, acesso) {
	const c = await consulta.ler(codigo, acesso, { t, travar: true });
	if (!c) throw regras.erro(404, `Cheque recebido ${codigo} não encontrado.`);
	return c;
}

async function exigirCliente(t, codigo) {
	const [c] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${b.PUB()}.cad_clie WHERE CODIGO = :c`, { c: inteiro(codigo) }, t);
	return c || null;
}

async function exigirEmpresa(t, filial) {
	const [e] = await b.consultar(`SELECT FILIAL AS filial FROM ${b.PRI()}.empresas WHERE FILIAL = :f AND IFNULL(ATIVO, 'S') = 'S'`, { f: inteiro(filial) }, t);
	return e || null;
}

/**
 * Confere os dados do cheque (todos os campos de uma vez: a resposta 422 lista o que falta) e devolve os valores
 * normalizados. `pode`: campos que podem ser gravados (na alteração, os de camposAlteraveis).
 */
async function conferir(t, dados, { pode, atual = null, comEmpresa, acesso = {} }) {
	const erros = [];
	const v = {};
	const usar = (campo) => pode.has(campo) && dados[campo] !== undefined;
	if (usar('cliente')) {
		const cli = inteiro(dados.cliente) > 0 ? await exigirCliente(t, dados.cliente) : null;
		if (!cli) erros.push('Informe o cliente.'); else v.cliente = cli;
	}
	if (usar('banco')) {
		v.banco = regras.normalizarBanco(dados.banco);
		if (!v.banco) erros.push('Informe o banco (3 dígitos e o dígito, ex.: 001-9).');
		else {
			const [bc] = await b.consultar(`SELECT CODIGO FROM ${b.PUB()}.bancos WHERE LEFT(CODIGO, 3) = :c LIMIT 1`, { c: v.banco.slice(0, 3) }, t).catch(() => [{}]);
			if (!bc) erros.push(`O banco ${v.banco.slice(0, 3)} não está cadastrado.`);
		}
	}
	for (const [campo, rotulo, max] of [['agencia', 'a agência', 10], ['conta', 'a conta', 20], ['numero', 'o número do cheque', 20], ['emitente', 'o emitente', 100]]) {
		if (!usar(campo)) continue;
		v[campo] = texto(dados[campo], max);
		if (!v[campo]) erros.push(`Informe ${rotulo}.`);
	}
	if (usar('valor')) {
		v.valor = valorDe(dados.valor);
		if (!(v.valor > 0)) erros.push('Informe um valor maior que zero.');
	}
	if (usar('vencimento')) {
		v.vencimento = b.dataValida(dados.vencimento);
		if (!v.vencimento) erros.push('Informe um vencimento válido.');
		else if (vencimentos.erro(v.vencimento, atual && atual.vencimento)) erros.push(vencimentos.erro(v.vencimento));
	}
	if (usar('historico')) v.historico = String(dados.historico ?? '').trim().slice(0, 5000);
	if (usar('filial') && comEmpresa) {
		if (inteiro(dados.filial) > 0) {
			const e = await exigirEmpresa(t, dados.filial);
			if (!e) erros.push(`A empresa ${dados.filial} não existe ou está inativa.`);
			else if (Array.isArray(acesso.filiais) && !acesso.filiais.map(Number).includes(Number(e.filial))) erros.push(`A empresa ${e.filial} não está liberada para você.`);
			else v.filial = e.filial;
		} else v.filial = 0;
	}
	if (erros.length) throw regras.erro(422, erros.length === 1 ? erros[0] : `Confira os campos: ${erros.join(' ')}`, erros);

	// Repetido: com os dados novos sobre os atuais
	const chave = {
		banco: v.banco ?? (atual && atual.banco), agencia: v.agencia ?? (atual && atual.agencia),
		conta: v.conta ?? (atual && atual.conta), numero: v.numero ?? (atual && atual.numero),
	};
	if (chave.banco && chave.agencia && chave.conta && chave.numero) {
		const iguais = await consulta.repetidos(t, chave, atual ? atual.codigo : 0);
		if (iguais.length) {
			const r = iguais[0];
			throw regras.erro(409, `Já existe o cheque recebido ${r.codigo} com o mesmo banco, agência, conta e número (nº ${r.numero}, R$ ${b.moeda(r.valor)}, ${regras.SITUACOES[r.situacao] || r.situacao}).`,
				iguais.map((x) => `Cheque ${x.codigo}: nº ${x.numero} - R$ ${b.moeda(x.valor)}`));
		}
	}
	return v;
}

/**
 * Novo: com o caixa do usuário aberto o cheque entra "Em caixa" (COD_CAIXA = sessão) e soma no saldo de cheques do
 * caixa; sem caixa, "Em carteira" com a conta de origem escolhida (liberada ao usuário). Devolve { depois }.
 */
async function novo(dados, acesso) {
	return b.emTransacao(null, async (t) => {
		const comEmpresa = await empresaNoCheque(t);
		const pode = new Set(['cliente', 'banco', 'agencia', 'conta', 'numero', 'valor', 'vencimento', 'emitente', 'historico', 'filial']);
		// Obrigatórios ausentes entram na conferência como vazios (a resposta lista todos)
		const obrigatorios = Object.fromEntries(['cliente', 'banco', 'agencia', 'conta', 'numero', 'valor', 'vencimento', 'emitente'].map((k) => [k, dados[k] ?? '']));
		const v = await conferir(t, { ...dados, ...obrigatorios }, { pode, comEmpresa, acesso });
		const sessao = await caixa.abertaDoUsuario(t, acesso.usuario, { travar: true });
		let origem = 0;
		if (!sessao) {
			const contaOrigem = await consulta.conta(inteiro(dados.conta_origem), acesso, { caixa: true, t });
			if (!contaOrigem) throw regras.erro(422, 'Informe a conta de origem do cheque (ativa e liberada para você em Colaboradores > Contas do colaborador).');
			origem = contaOrigem.codigo;
		}
		const codigo = await b.inserir(`INSERT INTO ${b.FIN()}.cheques (CONTA_ORIGEM, CONTA_DESTINO, CLIENTE, NUM_CHEQUE, BANCO, AGENCIA, CONTA, VALOR, JUROS, VENCIMENTO,
				EMITENTE, HISTORICO, SITUACAO, COD_CAIXA, ALINEA, DATA_CADASTRO, FORNEC_PAGO, CONTA_DEPOSITO, CONTA_DESCONTO, FILIAL_DEPOSITO)
			VALUES (:origem, 0, :cliente, :numero, :banco, :agencia, :conta, :valor, 0, :vencimento, :emitente, CONVERT(:historico USING latin1), :situacao, :caixa, 0,
				:data, 0, 0, 0, :filial)`, {
			origem: sessao ? sessao.id : origem, cliente: v.cliente.codigo, numero: v.numero, banco: v.banco, agencia: v.agencia, conta: v.conta, valor: v.valor,
			vencimento: v.vencimento, emitente: v.emitente, historico: v.historico || '', situacao: sessao ? 'X' : 'C', caixa: sessao ? sessao.id : 0,
			data: b.agora().data, filial: v.filial || 0,
		}, t);
		if (sessao) await caixa.gravarSaldos(t, sessao.id);
		return { depois: await consulta.ler(codigo, acesso, { t }), caixa: sessao ? sessao.id : 0 };
	});
}

/** Alterar (campos em regras.camposAlteraveis). Devolve { antes, depois }. */
async function alterar(codigo, dados, acesso) {
	return b.emTransacao(null, async (t) => {
		const c = await exigirCheque(t, codigo, acesso);
		if (!c.acoes.alterar.pode) throw regras.erro(409, c.acoes.alterar.motivo);
		const pode = new Set(c.campos_alteraveis);
		const v = await conferir(t, dados, { pode, atual: c, comEmpresa: await empresaNoCheque(t), acesso });
		const sets = {};
		if (v.cliente) sets.CLIENTE = v.cliente.codigo;
		for (const [k, col] of [['banco', 'BANCO'], ['agencia', 'AGENCIA'], ['conta', 'CONTA'], ['numero', 'NUM_CHEQUE'], ['valor', 'VALOR'],
			['vencimento', 'VENCIMENTO'], ['emitente', 'EMITENTE'], ['historico', 'HISTORICO'], ['filial', 'FILIAL_DEPOSITO']]) {
			if (v[k] !== undefined) sets[col] = v[k];
		}
		if (pode.has('conta_origem') && dados.conta_origem !== undefined && !c.cod_caixa && inteiro(dados.conta_origem) !== c.conta_origem) {
			const contaOrigem = await consulta.conta(inteiro(dados.conta_origem), acesso, { caixa: true, t });
			if (!contaOrigem) throw regras.erro(422, 'Informe a conta de origem do cheque (ativa e liberada para você).');
			sets.CONTA_ORIGEM = contaOrigem.codigo;
		}
		if (Object.keys(sets).length) {
			const lista = Object.keys(sets).map((k) => (k === 'HISTORICO' ? 'HISTORICO = CONVERT(:HISTORICO USING latin1)' : `${k} = :${k}`));
			await b.executar(`UPDATE ${b.FIN()}.cheques SET ${lista.join(', ')} WHERE CODIGO = :codigo`, { ...sets, codigo: c.codigo }, t);
		}
		return { antes: c, depois: await consulta.ler(c.codigo, acesso, { t }) };
	});
}

/** Confere todos antes de gravar: se algum não puder, nenhum muda (lista dos motivos em detalhes). */
async function conferirTodos(t, codigos, acesso, acao) {
	const lista = [...new Set(codigos.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos um cheque.');
	const cheques = [];
	const recusados = [];
	for (const codigo of lista) {
		const c = await consulta.ler(codigo, acesso, { t, travar: true });
		if (!c) recusados.push(`Cheque ${codigo}: não encontrado.`);
		else if (!c.acoes[acao].pode) recusados.push(`Cheque ${c.codigo} (nº ${c.numero}): ${c.acoes[acao].motivo}`);
		else cheques.push(c);
	}
	if (recusados.length) {
		const msg = lista.length === 1 ? recusados[0].replace(/^Cheque [^:]+: /, '') : `${recusados.length} cheque(s) não podem ser excluídos, então nenhum foi excluído: ${recusados.join(' ')}`;
		throw regras.erro(409, msg, recusados);
	}
	return cheques;
}

/**
 * Excluir (tudo ou nada): o cheque do caixa sai do saldo de cheques do caixa e, se foi trocado, a troca é desfeita
 * (o dinheiro volta ao caixa e o lançamento da troca é excluído). Devolve os cheques excluídos.
 */
async function excluir(codigos, acesso) {
	return b.emTransacao(null, async (t) => {
		const cheques = await conferirTodos(t, codigos, acesso, 'excluir');
		const sessoes = new Set();
		for (const c of cheques) {
			if (c.situacao === 'X' && c.caixa) {
				if (c.cod_troca) await caixa.excluirLancamento(t, c.cod_troca);
				sessoes.add(c.caixa.id);
			}
			await b.executar(`DELETE FROM ${b.FIN()}.cheques WHERE CODIGO = :codigo`, { codigo: c.codigo }, t);
		}
		for (const s of sessoes) await caixa.gravarSaldos(t, s);
		return cheques;
	});
}

module.exports = { novo, alterar, excluir, exigirCheque, exigirCliente, exigirEmpresa, empresaNoCheque, inteiro, valorDe };
