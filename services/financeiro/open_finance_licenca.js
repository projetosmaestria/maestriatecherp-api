/**
 * Licença do Open Finance: quantas contas a empresa pode ligar (Contas movimento > Open Finance).
 *
 * A quantidade contratada fica na Xkey (Xkey Chamados > Habilitações > Produtos: "Usuários" do módulo OpenFinance do
 * SAX - OpenFinance), somada entre a matriz e as filiais (mesma raiz de CNPJ; CPF inteiro para pessoa física). Em uso:
 * as contas com o Open Finance ligado neste banco cujo titular (CNPJ da filial da conta) é do mesmo grupo, mais as
 * contas do grupo cadastradas pela API do Open Finance do Xkey Chamados. Sem vaga, o vínculo é recusado (409); sem
 * resposta da Xkey, também (503): a licença não é conferida, então a conta não é ligada.
 *
 * Consulta: POST saxweb_app/open_finance_licenca { cnpj, token, titular } na Xkey (saxwebv2), com o token_api da
 * empresa (não vai ao navegador) → { grupo, limite, em_uso_xkey }.
 */
const contasMovimento = require('../../models/financeiro/contas_movimento');
const Filial = require('../../models/parametro/empresa');
const bancoEmpresa = require('../../utils/banco_empresa');
const { limpar: limparDocumento } = require('../../utils/documentos');
const loginXkey = require('../geral/login_xkey');

class ErroLicenca extends Error {
	constructor(mensagem, status) {
		super(mensagem);
		this.status = status;
	}
}

const MSG_SEM_RESPOSTA = 'Não foi possível conferir na MaestriaTech a quantidade de contas do Open Finance contratada. Tente novamente em instantes; se continuar, fale com o suporte.';

/** Grupo da licença: raiz do CNPJ (8 primeiros) ou o CPF inteiro; '' se não for CNPJ nem CPF. */
function grupo(documento) {
	const d = limparDocumento(documento || '');
	if (d.length === 14) return d.slice(0, 8);
	return d.length === 11 ? d : '';
}

const simulado = () => String(bancoEmpresa.config('OPEN_FINANCE_SIMULADO') || '').toUpperCase() === 'S';

/** Contas deste banco com o Open Finance ligado e titular no grupo (a conta que está sendo ligada fica de fora). */
async function emUsoNoErp(grupoLicenca, contaAtual) {
	const contas = await contasMovimento.findAll({ where: { open_finance: true }, attributes: ['codigo', 'filial'], raw: true });
	const outras = contas.filter((c) => Number(c.codigo) !== Number(contaAtual));
	if (!outras.length) return 0;
	const codigos = [...new Set(outras.map((c) => c.filial))];
	const lista = await Filial.findAll({ where: { codigo: codigos }, attributes: ['codigo', 'cnpj'], raw: true });
	const grupoDaFilial = new Map(lista.map((f) => [Number(f.codigo), grupo(f.cnpj)]));
	return outras.filter((c) => grupoDaFilial.get(Number(c.filial)) === grupoLicenca).length;
}

async function consultarXkey(empresa, titular) {
	const url = loginXkey.urlXkey('open_finance_licenca', 'XKEY_OPEN_FINANCE_LICENCA_URL');
	let r;
	try {
		r = await loginXkey.postarXkey(url, { cnpj: empresa.cnpj, token: empresa.tokenApi, titular });
	} catch (erro) {
		throw new ErroLicenca(MSG_SEM_RESPOSTA, 503);
	}
	if (r.status === 401 || r.status === 404) {
		throw new ErroLicenca('A MaestriaTech não reconheceu esta empresa para conferir a licença do Open Finance. Fale com o suporte.', 503);
	}
	if (!r.ok || !r.json || typeof r.json.limite === 'undefined') throw new ErroLicenca(MSG_SEM_RESPOSTA, 503);
	return { limite: Number(r.json.limite) || 0, emUsoXkey: Number(r.json.em_uso_xkey) || 0 };
}

/**
 * Confere se cabe mais uma conta do titular. Devolve { limite, emUso } (emUso sem a conta atual) ou lança ErroLicenca
 * (409 sem vaga ou sem habilitação; 503 sem a Xkey). Ambiente simulado e banco único (demo) não conferem.
 */
async function conferirVaga({ titular, contaAtual = null }) {
	const empresa = bancoEmpresa.atual();
	if (simulado() || !empresa || !empresa.cnpj) return { conferida: false };
	if (!empresa.tokenApi) {
		throw new ErroLicenca('Esta empresa não tem o token da API cadastrado na MaestriaTech, e a licença do Open Finance não pode ser conferida. Fale com o suporte.', 503);
	}
	const grupoLicenca = grupo(titular) || grupo(empresa.cnpj);
	const { limite, emUsoXkey } = await consultarXkey(empresa, limparDocumento(titular || '') || empresa.cnpj);
	const emUso = emUsoXkey + await emUsoNoErp(grupoLicenca, contaAtual);
	if (limite <= 0) {
		throw new ErroLicenca('Esta empresa não tem o MaestriaTech - OpenFinance habilitado na MaestriaTech (ou está sem a quantidade de contas). Fale com a MaestriaTech para contratar.', 409);
	}
	if (emUso >= limite) {
		throw new ErroLicenca(`Limite de contas do Open Finance atingido: ${emUso} em uso de ${limite} contratada(s) (matriz e filiais somadas). Para ligar outra conta, desligue o Open Finance de uma conta que não usa mais ou fale com a MaestriaTech para aumentar a quantidade.`, 409);
	}
	return { conferida: true, limite, emUso };
}

module.exports = { conferirVaga, grupo, ErroLicenca };
