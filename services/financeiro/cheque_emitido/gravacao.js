const b = require('../baixa/banco');
const conta = require('../baixa/conta');
const caixa = require('../caixa_balcao');
const regras = require('./regras');
const consulta = require('./consulta');
const vencimentos = require('../../../utils/vencimento');

/*
 * Novo, Alterar, Excluir e Cancelar dos cheques emitidos (CadChequesEmitidos.pas e ChequesEmitidos.pas do desktop).
 * Cada gravação roda numa transação e trava o cheque (FOR UPDATE) antes de conferir. Diferenças de propósito:
 *   - Novo preenche a folha escolhida pelo código (o desktop gravava "a folha sem valor com este número nesta conta":
 *     com número repetido no talão, várias folhas recebiam o mesmo valor e lançamento, e sem folha livre o débito
 *     ficava lançado sem cheque);
 *   - Alterar mantém a data do lançamento de conta (o desktop a trocava pela data do dia), troca o número só com uma
 *     folha em branco (o desktop podia renumerar um cheque já usado) e, na troca de conta, move só o valor do cheque
 *     entre os saldos das duas contas (o desktop recalculava o saldo inteiro das duas);
 *   - Excluir e Cancelar tiram também o rateio do lançamento e recusam o cheque que divide o lançamento com outro.
 * Não conhece HTTP: as regras quebradas viram ErroBaixa (status + mensagem).
 */

const TAMANHO_HISTORICO = 250;
const PREFIXO_MVTO = /^\[Cheque N\.º [^\]]*\]\s*/;
const historicoDoLancamento = (numero, historico) => `[Cheque N.º ${numero}] ${historico}`.slice(0, TAMANHO_HISTORICO);

const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);
const valorDe = (v) => b.r2(typeof v === 'string' ? Number(v.replace(/\./g, '').replace(',', '.')) : v);

async function exigirCheque(t, codigo, acesso) {
	const c = await consulta.ler(codigo, acesso, { t, travar: true });
	if (!c) throw regras.erro(404, `Cheque emitido ${codigo} não encontrado.`);
	return c;
}

async function exigirFornecedor(t, codigo) {
	const [f] = await b.consultar(`SELECT CODIGO AS codigo, COALESCE(NULLIF(TRIM(RAZAO_SOCIAL), ''), TRIM(NOME_FANTASIA)) AS nome
		FROM ${b.PUB()}.cad_forn WHERE CODIGO = :codigo`, { codigo: inteiro(codigo) }, t);
	if (!f) throw regras.erro(422, 'Informe o fornecedor.');
	return f;
}

async function exigirCentro(t, codigo) {
	if (!(inteiro(codigo) > 0)) return { codigo: 0, nome: '' };
	const [c] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c`, { c: inteiro(codigo) }, t);
	if (!c) throw regras.erro(422, `O centro de custo ${codigo} não existe.`);
	return c;
}

/** Folha do talão ainda em branco, travada, numa conta liberada ao usuário (que não seja caixa). */
async function exigirFolha(t, codigo, acesso) {
	const f = await consulta.ler(codigo, acesso, { t, travar: true });
	if (!f) throw regras.erro(422, 'Escolha a folha do talão (número do cheque).');
	if (!regras.emBranco(f)) throw regras.erro(409, `A folha ${f.numero} da conta ${f.conta_nome || f.conta} não está mais em branco (pode ter sido usada agora há pouco). Escolha outra.`);
	const c = await consulta.conta(f.conta, acesso, { t });
	if (!c) throw regras.erro(422, `A conta ${f.conta} não está ativa ou não está liberada para você (Colaboradores > Contas do colaborador e Liberação de filial).`);
	return { ...f, conta_dados: c };
}

const gravarHistorico = (t, codigo, campos) => {
	const sets = Object.keys(campos).map((k) => (k === 'HISTORICO' ? 'HISTORICO = CONVERT(:HISTORICO USING latin1)' : `${k} = :${k}`));
	return b.executar(`UPDATE ${b.FIN()}.che_emit SET ${sets.join(', ')} WHERE CODIGO = :codigo`, { ...campos, codigo }, t);
};

/** Tira o rateio do lançamento (TRateioUtils.excluirMovimentoRateio) e o lançamento, desfazendo o efeito nos saldos. */
async function excluirLancamento(t, mvto) {
	if (!(Number(mvto) > 0)) return null;
	await b.executar(`DELETE FROM ${b.FIN()}.mv_conta_rateio WHERE MV_CONTA_ID = :id`, { id: Number(mvto) }, t);
	return conta.excluir(t, mvto);
}

/**
 * Novo: preenche a folha em branco e debita o valor na conta, na data de emissão (como o desktop, que lança na data
 * do dia). Devolve { antes, depois }.
 */
async function novo(dados, acesso) {
	return b.emTransacao(null, async (t) => {
		const folha = await exigirFolha(t, inteiro(dados.folha), acesso);
		const fornecedor = await exigirFornecedor(t, dados.fornecedor);
		const valor = valorDe(dados.valor);
		if (!(valor > 0)) throw regras.erro(422, 'Informe um valor maior que zero.');
		const vencimento = b.dataValida(dados.vencimento);
		if (!vencimento) throw regras.erro(422, 'Informe o vencimento.');
		if (vencimentos.erro(vencimento)) throw regras.erro(422, vencimentos.erro(vencimento));
		const emissao = b.dataValida(dados.emissao) || b.agora().data;
		const plano = await caixa.planoValido(t, dados.plano);
		const centro = await exigirCentro(t, dados.centro);
		const historico = String(dados.historico || '').trim() || `Pagamento do Fornecedor: ${fornecedor.codigo}/${fornecedor.nome}`;

		const mvto = await conta.lancar(t, {
			conta: folha.conta, tipo: 'D', valor, historico: historicoDoLancamento(folha.numero, historico), plano: plano.codigo, centro: centro.codigo, data: emissao,
		});
		await gravarHistorico(t, folha.codigo, {
			FORNECEDOR: fornecedor.codigo, CLIENTE: 0, VALOR: valor, VENCIMENTO: vencimento, HISTORICO: historico, CHAVE_MVTO: mvto,
			LIG_ID_CENTROCUSTO: centro.codigo, DATA_CADASTRO: emissao,
		});
		return { antes: folha, depois: await consulta.ler(folha.codigo, acesso, { t }) };
	});
}

/**
 * Alterar (campos em regras.camposAlteraveis). Troca de folha: o cheque fica com o número/conta/data do talão da
 * folha escolhida e a folha fica com os do cheque (como o desktop). Devolve { antes, depois }.
 */
async function alterar(codigo, dados, acesso) {
	return b.emTransacao(null, async (t) => {
		const c = await exigirCheque(t, codigo, acesso);
		if (!c.acoes.alterar.pode) throw regras.erro(409, c.acoes.alterar.motivo);
		const pode = new Set(c.campos_alteraveis);
		const campos = {};
		if (dados.historico !== undefined) campos.HISTORICO = String(dados.historico || '').trim();
		if (pode.has('vencimento') && dados.vencimento !== undefined) {
			const v = b.dataValida(dados.vencimento);
			if (!v) throw regras.erro(422, 'Informe o vencimento.');
			if (vencimentos.erro(v, c.vencimento)) throw regras.erro(422, vencimentos.erro(v));
			campos.VENCIMENTO = v;
		}
		const mudaPlano = pode.has('plano') && c.lancamento && (dados.plano !== undefined || dados.centro !== undefined);
		const plano = mudaPlano ? await caixa.planoValido(t, dados.plano ?? c.lancamento.plano) : null;
		const centro = mudaPlano ? await exigirCentro(t, dados.centro ?? c.lancamento.centro) : null;
		if (centro) campos.LIG_ID_CENTROCUSTO = centro.codigo;

		let numero = c.numero;
		let contaNova = c.conta;
		const folhaNova = pode.has('folha') ? inteiro(dados.folha) : 0;
		if (folhaNova && folhaNova !== c.codigo) {
			const f = await exigirFolha(t, folhaNova, acesso);
			if (c.lancamento && c.lancamento.conciliado === 'S' && f.conta !== c.conta) throw regras.erro(409, 'O lançamento deste cheque já está conciliado: a conta não pode mudar.');
			// Troca número, conta e data do talão entre o cheque e a folha
			await b.executar(`UPDATE ${b.FIN()}.che_emit SET NUM_CHEQUE = :numero, CONTA = :conta, DATA_TALAO = :talao WHERE CODIGO = :codigo`,
				{ numero: c.numero, conta: c.conta, talao: c.data_talao || '0000-00-00', codigo: f.codigo }, t);
			Object.assign(campos, { NUM_CHEQUE: f.numero, CONTA: f.conta, DATA_TALAO: f.data_talao || '0000-00-00' });
			numero = f.numero;
			contaNova = f.conta;
		}
		if (Object.keys(campos).length) await gravarHistorico(t, c.codigo, campos);

		const trocouFolha = numero !== c.numero || contaNova !== c.conta;
		if (c.lancamento && (mudaPlano || trocouFolha)) {
			const mv = c.lancamento;
			const historicoMv = PREFIXO_MVTO.test(mv.historico || '') || numero !== c.numero
				? historicoDoLancamento(numero, String(mv.historico || '').replace(PREFIXO_MVTO, '') || campos.HISTORICO || c.historico)
				: mv.historico;
			const contaMv = trocouFolha ? contaNova : mv.conta;
			await b.executar(`UPDATE ${b.FIN()}.mv_conta SET CONTA = :conta, CENTRO_CUSTO = :plano, LIG_ID_CENTROCUSTO = :centro, HISTORICO = :historico WHERE CODIGO = :id`, {
				conta: contaMv, plano: plano ? plano.codigo : mv.plano, centro: centro ? centro.codigo : mv.centro, historico: historicoMv, id: mv.id,
			}, t);
			if (contaMv !== mv.conta) {
				// O valor sai do saldo da conta antiga e vai para a nova (pelo tipo e valor lançados)
				await conta.ajustarSaldo(t, mv.conta, mv.tipo === 'C' ? 'D' : 'C', 'S', mv.valor);
				await conta.ajustarSaldo(t, contaNova, mv.tipo, 'S', mv.valor);
			}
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
		else if (!c.acoes[acao].pode) recusados.push(`Cheque ${c.numero}: ${c.acoes[acao].motivo}`);
		else cheques.push(c);
	}
	if (recusados.length) {
		const verbo = { excluir: 'excluído', cancelar: 'cancelado' }[acao] || 'alterado';
		const msg = lista.length === 1 ? recusados[0].replace(/^Cheque [^:]+: /, '') : `${recusados.length} cheque(s) não podem ser ${verbo}s, então nenhum foi ${verbo}: ${recusados.join(' ')}`;
		throw regras.erro(409, msg, recusados);
	}
	return cheques;
}

/** Excluir (tudo ou nada): tira o lançamento de conta (saldos acertados) e o cheque. Devolve os cheques excluídos. */
async function excluir(codigos, acesso) {
	return b.emTransacao(null, async (t) => {
		const cheques = await conferirTodos(t, codigos, acesso, 'excluir');
		for (const c of cheques) {
			await excluirLancamento(t, c.chave_mvto);
			await b.executar(`DELETE FROM ${b.FIN()}.che_emit WHERE CODIGO = :codigo`, { codigo: c.codigo }, t);
		}
		return cheques;
	});
}

/** Cancelar (tudo ou nada): tira o lançamento (com valor) e marca Cancelado na data. Devolve [{ antes, depois }]. */
async function cancelar(codigos, acesso) {
	return b.emTransacao(null, async (t) => {
		const cheques = await conferirTodos(t, codigos, acesso, 'cancelar');
		const hoje = b.agora().data;
		const feitos = [];
		for (const c of cheques) {
			if (Number(c.valor) > 0) await excluirLancamento(t, c.chave_mvto);
			await b.executar(`UPDATE ${b.FIN()}.che_emit SET SITUACAO = 'C', DATA_BAIXA = :hoje, CHAVE_MVTO = IF(VALOR > 0, 0, CHAVE_MVTO),
				DATA_CADASTRO = IF(DATA_CADASTRO > '1900-01-01', DATA_CADASTRO, :hoje) WHERE CODIGO = :codigo`, { hoje, codigo: c.codigo }, t);
			feitos.push({ antes: c, depois: await consulta.ler(c.codigo, acesso, { t }) });
		}
		return feitos;
	});
}

module.exports = { novo, alterar, excluir, cancelar, excluirLancamento, exigirCheque, exigirCentro, exigirFornecedor, historicoDoLancamento, valorDe, inteiro };
