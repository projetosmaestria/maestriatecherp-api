const principal = require('../../databases/sq_principal');
const { QueryTypes } = require('sequelize');
const parametrosCliente = require('../../utils/parametros_cliente');

/*
 * Empresa que já vem escolhida nos cadastros da Imobiliária, como no desktop: com "Exigir a empresa nos cadastros"
 * (principal.parametros.EXIGIR_EMPRESA = S) o registro novo abre com a empresa do login. Só vale empresa liberada ao
 * usuário; quem tem uma empresa só já abre com ela. A escolha continua podendo ser trocada na tela.
 */

async function exigirEmpresa() {
	try {
		const [p] = await principal.query('SELECT EXIGIR_EMPRESA e FROM parametros LIMIT 1', { type: QueryTypes.SELECT });
		return !!p && String(p.e || '').toUpperCase() === 'S';
	} catch (e) {
		return false;
	}
}

/** empresas: as liberadas ao usuário ([{ filial }]). Devolve { exigir_empresa: 'S'|'N', filial_inicial } (0 = nenhuma). */
async function empresaInicial(empresas) {
	const [exigir, doLogin] = await Promise.all([exigirEmpresa(), parametrosCliente.empresaDoLogin().catch(() => null)]);
	const login = doLogin ? Number(doLogin.filial) || 0 : 0;
	const inicial = exigir && empresas.some((e) => Number(e.filial) === login) ? login : (empresas.length === 1 ? Number(empresas[0].filial) : 0);
	return { exigir_empresa: exigir ? 'S' : 'N', filial_inicial: inicial };
}

module.exports = { empresaInicial, exigirEmpresa };
