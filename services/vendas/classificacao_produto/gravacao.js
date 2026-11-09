const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');
const cat = require('./catalogo');

/*
 * Gravação da classificação de produtos (CadClassificacaoProdutos.btnGravarClick, VerificarExclusao e
 * AjustarMascaraParaPadraoSistema do desktop), sempre numa transação. Diferenças de propósito:
 *   - o pai é sempre o prefixo do código: SUPERIOR (nível) e ID_CLASSIFICACAO_TITULAR são gravados coerentes;
 *   - o nome repetido é conferido sem contar a própria classificação (o desktop recusava alterar sem mudar o nome);
 *   - inativar (o "Excluir" do desktop) exige não ter classificações ativas abaixo nem produtos, também pelo Alterar
 *     (o desktop deixava pelo "Ativo" do cadastro), e reativar exige o pai ativo;
 *   - a data de cadastro não muda ao alterar (o desktop gravava a data do dia a cada alteração);
 *   - o ajuste de estrutura trata os 8 níveis, não corta dígitos e mostra o plano antes de aplicar.
 */

const PUB = () => cat.PUB();

async function nomeRepetido(t, nome, id) {
	const [r] = await b.consultar(`SELECT ID, COD_CLASSIFICACAO FROM ${PUB()}.classificacao_produto WHERE NOME = :nome AND ID <> :id LIMIT 1`, { nome, id: Number(id) || 0 }, t);
	return r || null;
}

/** Motivo que impede inativar (null: pode). */
function impedeInativar(l, u) {
	const m = [];
	if (u.abaixo_ativas) m.push(`tem ${u.abaixo_ativas} classificação(ões) ativa(s) abaixo (inative as de baixo antes)`);
	if (u.produtos) m.push(`está em ${u.produtos} produto(s)`);
	return m.length ? `${l.COD_CLASSIFICACAO} - ${l.NOME}: ${m.join('; ')}.` : null;
}

async function paiDe(t, codigo) {
	const codigoPai = regras.pai(codigo);
	return codigoPai ? consulta.porCodigo(codigoPai, t) : null;
}

/** Grava (nova sem `id`). Devolve { antes, depois } no formato da tela (para o log). */
async function gravar(id, dados) {
	const novo = !id;
	const c = regras.normalizar(dados, { novo });
	return b.emTransacao(null, async (t) => {
		const gravada = novo ? null : await consulta.bruta(id, t, { travar: true });
		if (!novo && !gravada) throw regras.erro(404, `Classificação ${id} não encontrada.`);
		const codigo = novo ? c.COD_CLASSIFICACAO : gravada.COD_CLASSIFICACAO;
		const repetido = await nomeRepetido(t, c.NOME, id);
		if (repetido) throw regras.erro(409, `O nome ${c.NOME} já é usado na classificação ${repetido.COD_CLASSIFICACAO} (nº ${repetido.ID}).`, { repetida: Number(repetido.ID) });
		const pai = await paiDe(t, codigo);
		if (regras.nivel(codigo) > 1 && !pai) throw regras.erro(422, `Não existe a classificação ${regras.pai(codigo)}, que seria a classificação pai de ${codigo}.`);

		if (novo) {
			const existe = await consulta.porCodigo(codigo, t);
			if (existe) throw regras.erro(409, `O código ${codigo} já é da classificação ${existe.ID} - ${existe.NOME}.`, { repetida: Number(existe.ID) });
			if (pai && pai.ATIVO === 'N') throw regras.erro(422, `A classificação pai ${pai.COD_CLASSIFICACAO} - ${pai.NOME} está inativa. Escolha outra ou reative-a antes.`);
			const novoId = Number(await b.inserir(`INSERT INTO ${PUB()}.classificacao_produto (NOME, SUPERIOR, COD_CLASSIFICACAO, ATIVO, ID_CLASSIFICACAO_TITULAR, DATA_CADASTRO)
				VALUES (:NOME, :superior, :codigo, 'S', :titular, CURDATE())`, { ...c, codigo, superior: regras.nivel(codigo) - 1, titular: pai ? Number(pai.ID) : 0 }, t));
			return { antes: null, depois: consulta.basico(await consulta.bruta(novoId, t)) };
		}

		if (c.ATIVO !== (gravada.ATIVO === 'N' ? 'N' : 'S')) await conferirSituacao(t, gravada, c.ATIVO);
		await b.executar(`UPDATE ${PUB()}.classificacao_produto SET NOME = :NOME, ATIVO = :ATIVO, SUPERIOR = :superior, ID_CLASSIFICACAO_TITULAR = :titular WHERE ID = :id`,
			{ ...c, superior: regras.nivel(codigo) - 1, titular: pai ? Number(pai.ID) : 0, id: Number(gravada.ID) }, t);
		return { antes: consulta.basico(gravada), depois: consulta.basico(await consulta.bruta(gravada.ID, t)) };
	});
}

/** Lança 409 se a classificação não pode ir para a situação pedida. */
async function conferirSituacao(t, l, ativo) {
	if (ativo === 'N') {
		const motivo = impedeInativar(l, await consulta.uso(l.COD_CLASSIFICACAO, l.ID, t));
		if (motivo) throw regras.erro(409, `Não é possível inativar a classificação ${motivo}`, [motivo]);
	} else {
		const pai = await paiDe(t, l.COD_CLASSIFICACAO);
		if (pai && pai.ATIVO === 'N') throw regras.erro(409, `Não é possível reativar ${l.COD_CLASSIFICACAO} - ${l.NOME}: a classificação pai ${pai.COD_CLASSIFICACAO} - ${pai.NOME} está inativa.`);
	}
}

/**
 * Inativa (o "Excluir" do desktop) ou reativa várias, tudo ou nada. Na reativação vai do nível de cima para baixo,
 * para que um pai reativado junto libere as filhas. Devolve [{ antes, depois }] das que mudaram.
 */
async function mudarSituacao(ids, ativo) {
	const lista = [...new Set(ids.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos uma classificação.');
	return b.emTransacao(null, async (t) => {
		const alvos = [];
		for (const id of lista) {
			const l = await consulta.bruta(id, t, { travar: true });
			if (!l) throw regras.erro(404, `Classificação ${id} não encontrada.`);
			alvos.push(l);
		}
		// Inativar: as de baixo primeiro; reativar: as de cima primeiro
		alvos.sort((x, y) => (ativo === 'N' ? -1 : 1) * (regras.nivel(x.COD_CLASSIFICACAO) - regras.nivel(y.COD_CLASSIFICACAO)));
		const problemas = [];
		const feitas = [];
		for (const l of alvos) {
			if ((l.ATIVO === 'N' ? 'N' : 'S') === ativo) continue;
			try {
				await conferirSituacao(t, l, ativo);
				await b.executar(`UPDATE ${PUB()}.classificacao_produto SET ATIVO = :ativo WHERE ID = :id`, { ativo, id: l.ID }, t);
				feitas.push({ antes: consulta.basico(l), depois: { ...consulta.basico(l), ativo } });
			} catch (e) {
				if (!(e instanceof b.ErroBaixa)) throw e;
				problemas.push(e.message);
			}
		}
		if (problemas.length) {
			const acao = ativo === 'N' ? 'inativada' : 'reativada';
			throw regras.erro(409, problemas.length === 1 && lista.length === 1 ? problemas[0] : `Nenhuma classificação foi ${acao}: ${problemas.length} não pode(m) mudar.`, problemas);
		}
		return feitas;
	});
}

async function todas(t) {
	return b.consultar(`SELECT ID, NOME, COD_CLASSIFICACAO, SUPERIOR, ID_CLASSIFICACAO_TITULAR FROM ${PUB()}.classificacao_produto ORDER BY COD_CLASSIFICACAO`, {}, t);
}

/** Plano do ajuste de estrutura (só leitura). */
async function previaAjuste() {
	return regras.planejarAjuste(await todas());
}

/**
 * Aplica o ajuste numa transação. Os códigos que mudam passam por um código provisório, para que trocas entre duas
 * classificações não esbarrem no índice único. Devolve o plano aplicado.
 */
async function aplicarAjuste() {
	return b.emTransacao(null, async (t) => {
		await b.consultar(`SELECT ID FROM ${PUB()}.classificacao_produto FOR UPDATE`, {}, t);
		const plano = regras.planejarAjuste(await todas(t));
		const trocas = plano.mudancas.filter((m) => m.de !== m.para);
		for (const m of trocas) await b.executar(`UPDATE ${PUB()}.classificacao_produto SET COD_CLASSIFICACAO = :tmp WHERE ID = :id`, { tmp: `~${m.id}`, id: m.id }, t);
		for (const m of plano.mudancas) {
			await b.executar(`UPDATE ${PUB()}.classificacao_produto SET COD_CLASSIFICACAO = :para, SUPERIOR = :superior, ID_CLASSIFICACAO_TITULAR = :titular WHERE ID = :id`, m, t);
		}
		return plano;
	});
}

module.exports = { gravar, mudarSituacao, previaAjuste, aplicarAjuste, impedeInativar };
